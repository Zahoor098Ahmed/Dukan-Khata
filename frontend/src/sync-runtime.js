import AsyncStorage from '@react-native-async-storage/async-storage';
import * as SecureStore from 'expo-secure-store';
import * as Crypto from 'expo-crypto';
import { openDatabaseAsync } from 'expo-sqlite';
import NetInfo from '@react-native-community/netinfo';
import { digits, normalizePhone } from './math';
import { initializeLedger, migrateLedger, syncState, drainQueue, recordSyncFailure, eraseLocalLedger } from './ledger-store';

const api = process.env.EXPO_PUBLIC_API_URL?.replace(/\/$/, '');
const activeKey = 'dukaan.session';
const deletionKey = 'dukaan.pendingDeviceDeletion';
const accountKey = phone => 'dukaan.account.' + phone;
const unlockAttemptsKey = phone => 'dukaan.unlock-attempts.' + phone;
const unlockCooldownMs = 60_000;
const secureOptions = { keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY };
const syncs = new Map();
const deleting = new Set();
const observers = new Set();
let database;

export async function request(path, token, body) {
  if (!api) throw new Error('network');
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15000);
  try {
    const response = await fetch(api + path, {
      headers: { 'Content-Type': 'application/json', ...(token && { Authorization: 'Bearer ' + token }) },
      method: body === undefined ? 'GET' : 'POST',
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: controller.signal
    });
    const payload = await response.json().catch(() => null);
    if (!response.ok) throw new Error(payload?.error || 'server');
    return payload;
  } catch (error) {
    if (error.name === 'AbortError' || error instanceof TypeError) throw new Error('network');
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

export function getLedgerDatabase() {
  database ??= openDatabaseAsync('dukaan-khata.db').then(async db => {
    await initializeLedger(db);
    const transaction = db.withExclusiveTransactionAsync.bind(db);
    let writes = Promise.resolve();
    db.withExclusiveTransactionAsync = task => {
      const result = writes.then(async () => {
        for (let retry = 0; ; retry++) {
          try { return await transaction(task); }
          catch (error) {
            if (retry === 4 || !/locked|busy/i.test(error.message)) throw error;
            await new Promise(resolve => setTimeout(resolve, 30 * 2 ** retry));
          }
        }
      });
      writes = result.catch(() => {});
      return result;
    };
    return db;
  }).catch(error => { database = null; throw error; });
  return database;
}

const secureRead = async key => JSON.parse((await SecureStore.getItemAsync(key)) || 'null');
const secureWrite = (key, value) => SecureStore.setItemAsync(key, JSON.stringify(value), secureOptions);
const saveAccount = account => secureWrite(accountKey(account.phone), account);

export async function activeAccount() {
  const pending = await secureRead(deletionKey);
  if (pending) await clearDeviceAccount(pending.phone);
  const active = await secureRead(activeKey);
  if (!active) return null;
  return await secureRead(accountKey(active.phone)) ?? active;
}
export async function prepareLedger(account) {
  const db = await getLedgerDatabase();
  const key = 'dukaan.ledger.' + account.phone;
  const legacy = await AsyncStorage.getItem(key);
  await migrateLedger(db, account.phone, legacy ? JSON.parse(legacy) : null, Crypto.randomUUID);
  if (legacy) await AsyncStorage.removeItem(key).catch(() => {});
  return db;
}

async function onlineAccount(account) {
  if (!account.pin) throw new Error('session');
  const body = { phone: account.phone, pin: account.pin };
  let result;
  if (account.registrationPending) {
    try { result = await request('/auth/register', null, body); }
    catch (error) {
      if (error.message !== 'duplicate') throw error;
    }
  }
  result ??= await request('/auth/login', null, body);
  const updated = { ...account, token: result.token, registrationPending: false };
  await saveAccount(updated);
  return updated;
}

export async function signIn(mode, fields) {
  const phone = normalizePhone(fields.phone);
  const pin = digits(fields.pin);
  if (!/^923\d{9}$/.test(phone) || !/^\d{4}$/.test(pin)) throw new Error('invalid');
  const cached = await secureRead(accountKey(phone));
  const attemptsKey = unlockAttemptsKey(phone);
  if (mode === 'login' && cached) {
    const now = Date.now();
    const previous = await secureRead(attemptsKey);
    if (previous?.count >= 5 && previous.until > now) throw new Error('tryLater');
    if (cached.pin !== pin) {
      const count = previous?.until > now ? previous.count + 1 : 1;
      await secureWrite(attemptsKey, { count, until: now + unlockCooldownMs });
    }
  }
  let account;
  if (mode === 'register') {
    if (cached) throw new Error('duplicate');
    // Register the shop on the device first. SecureStore holds the PIN for sync
    // enrollment and later offline unlock, separately from the ledger database.
    account = { phone, pin, token: null, registrationPending: true };
    await saveAccount(account);
  } else if (mode === 'login' && cached?.pin === pin) {
    account = cached;
  } else {
    if ((await NetInfo.fetch()).isConnected === false) {
      throw new Error(mode === 'login' && cached ? 'credentials' : 'network');
    }
    let result;
    const body = { phone, pin, ...(fields.code ? { code: digits(fields.code.trim()) } : {}) };
    if (mode === 'verify' && cached?.registrationPending) {
      try { result = await request('/auth/register', null, body); }
      catch (error) { if (error.message !== 'duplicate') throw error; }
    }
    result ??= await request('/auth/' + (['verify', 'recover'].includes(mode) ? mode : 'login'), null, body);
    account = { phone, pin, token: result.token, registrationPending: false };
    await saveAccount(account);
  }
  await SecureStore.deleteItemAsync(attemptsKey);
  await prepareLedger(account);
  await secureWrite(activeKey, { phone });
  return account;
}
export const endSession = () => SecureStore.deleteItemAsync(activeKey);
export const privacyUrl = api ? api + '/privacy' : null;

export function sendVerificationCode(number) {
  const phone = normalizePhone(number);
  if (!/^923\d{9}$/.test(phone)) throw new Error('invalid');
  return request('/auth/verification/start', null, { phone });
}

async function clearDeviceAccount(phone) {
  const db = await getLedgerDatabase();
  await eraseLocalLedger(db, phone);
  await AsyncStorage.removeItem('dukaan.ledger.' + phone);
  const storedPrefs = await AsyncStorage.getItem('dukaan.preferences');
  if (storedPrefs) {
    let preferences;
    try { preferences = JSON.parse(storedPrefs); } catch {}
    if (preferences?.reminders && Object.hasOwn(preferences.reminders, phone)) {
      delete preferences.reminders[phone];
      await AsyncStorage.setItem('dukaan.preferences', JSON.stringify(preferences));
    }
  }
  const active = await secureRead(activeKey);
  if (active?.phone === phone) await endSession();
  await SecureStore.deleteItemAsync(accountKey(phone));
  await SecureStore.deleteItemAsync(unlockAttemptsKey(phone));
  await SecureStore.deleteItemAsync(deletionKey);
}

export async function deleteAccount(number, suppliedPin) {
  const pin = digits(suppliedPin);
  if (!/^\d{4}$/.test(pin)) throw new Error('invalid');
  if (deleting.has(number)) return;
  deleting.add(number);
  try {
    await syncs.get(number);
    const account = await activeAccount();
    if (!account || account.phone !== number) throw new Error('session');
    if (account.registrationPending && !account.token) {
      if (account.pin !== pin) throw new Error('credentials');
    } else {
      try {
        await request('/account/delete', account.token, { pin });
      } catch (error) {
        if (error.message !== 'session') throw error;
        const renewed = await request('/auth/login', null, { phone: number, pin });
        await request('/account/delete', renewed.token, { pin });
      }
    }
    await secureWrite(deletionKey, { phone: number });
    await clearDeviceAccount(number);
    notify(number, 'deleted');
  } finally { deleting.delete(number); }
}

export function observeLedger(listener) {
  observers.add(listener);
  return () => observers.delete(listener);
}
const notify = (phone, event) => observers.forEach(listener => listener(phone, event));

export function syncLedger(account, { force = false } = {}) {
  if (deleting.has(account.phone)) return Promise.resolve(false);
  if (syncs.has(account.phone)) return syncs.get(account.phone);
  const run = (async () => {
    const db = await getLedgerDatabase();
    const state = await syncState(db, account.phone);
    if (!force && (state.retryAt > Date.now() || (await NetInfo.fetch()).isConnected === false)) return true;
    let current = await secureRead(accountKey(account.phone)) ?? account;
    try {
      if (!current.token) current = await onlineAccount(current);
      await drainQueue(db, account.phone, async batch => {
        try { return await request('/sync', current.token, batch); }
        catch (error) {
          if (error.message !== 'session') throw error;
          current = await onlineAccount(current);
          return request('/sync', current.token, batch);
        }
      }, () => notify(account.phone));
      return true;
    } catch (error) {
      if (error.message === 'accountDeleted') {
        await secureWrite(deletionKey, { phone: account.phone });
        await clearDeviceAccount(account.phone);
        notify(account.phone, 'deleted');
        return false;
      }
      await recordSyncFailure(db, account.phone, error.message || 'server');
      return false;
    } finally {
      notify(account.phone);
    }
  })().finally(() => syncs.delete(account.phone));
  syncs.set(account.phone, run);
  return run;
}

export async function currentSyncToken(account) {
  let current = await secureRead(accountKey(account.phone)) ?? account;
  if (!current.token) current = await onlineAccount(current);
  return current.token;
}
