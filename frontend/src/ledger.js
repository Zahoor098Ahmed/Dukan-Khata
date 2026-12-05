import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import NetInfo from '@react-native-community/netinfo';
import * as Crypto from 'expo-crypto';
import * as TaskManager from 'expo-task-manager';
import * as BackgroundTask from 'expo-background-task';
import { blank, ledgerView, queueChanges, clearRejectedChanges, backupLedger } from './ledger-store';
import {
  activeAccount, deleteAccount, endSession, observeLedger, prepareLedger, request, signIn, syncLedger, currentSyncToken
} from './sync-runtime';

export { groups } from './ledger-store';
export { request } from './sync-runtime';
const backgroundTask = 'dukaan-ledger-sync';
const initialView = { data: blank, pending: 0, oldest: null, rejected: 0, failures: 0, retryAt: 0, error: '' };
const oldEntryAge = 3 * 86400000;

TaskManager.defineTask(backgroundTask, async () => {
  try {
    const account = await activeAccount();
    if (!account) return BackgroundTask.BackgroundTaskResult.Success;
    await prepareLedger(account);
    return await syncLedger(account)
      ? BackgroundTask.BackgroundTaskResult.Success : BackgroundTask.BackgroundTaskResult.Failed;
  } catch {
    return BackgroundTask.BackgroundTaskResult.Failed;
  }
});
async function registerBackgroundTask() {
  if (!await TaskManager.isAvailableAsync() || await TaskManager.isTaskRegisteredAsync(backgroundTask)) return;
  await BackgroundTask.registerTaskAsync(backgroundTask, { minimumInterval: 15 });
}
const forgetBackgroundTask = async () => {
  if (await TaskManager.isTaskRegisteredAsync(backgroundTask)) await BackgroundTask.unregisterTaskAsync(backgroundTask);
};

export function useLedger() {
  const [ready, setReady] = useState(false);
  const [storageError, setStorageError] = useState(false);
  const [session, setSession] = useState(null);
  const [deletedPhone, setDeletedPhone] = useState(null);
  const [view, setView] = useState(initialView);
  const opened = useRef(null);
  const reload = useRef(0);
  const clearSession = useCallback(() => {
    opened.current = null;
    setSession(null);
    setView(initialView);
  }, []);

  const refresh = useCallback(async () => {
    const account = opened.current;
    if (!account) return;
    const generation = ++reload.current;
    const next = await ledgerView(account.db, account.phone);
    if (opened.current === account && generation === reload.current) setView(next);
  }, []);
  const open = useCallback(async account => {
    const db = await prepareLedger(account);
    const next = await ledgerView(db, account.phone);
    if (opened.current?.phone !== account.phone) opened.current = { phone: account.phone, db };
    setDeletedPhone(null);
    setView(next);
    setSession({ phone: account.phone });
  }, []);
  const boot = useCallback(async () => {
    setStorageError(false);
    try {
      const account = await activeAccount();
      if (account) await open(account);
    } catch {
      setStorageError(true);
    } finally { setReady(true); }
  }, [open]);
  useEffect(() => { boot(); }, [boot]);
  const sync = useCallback(async (force = false) => {
    const account = await activeAccount();
    if (account && account.phone === opened.current?.phone) {
      await syncLedger(account, { force });
      await refresh();
    } else if (!account && opened.current) {
      clearSession();
    }
  }, [refresh, clearSession]);
  const kick = useCallback(() => { sync().catch(() => {}); }, [sync]);

  useEffect(() => {
    if (!session) return;
    const observe = observeLedger((phone, event) => {
      if (phone !== session.phone) return;
      if (event === 'deleted') {
        setDeletedPhone(phone);
        clearSession();
      }
      else refresh().catch(() => {});
    });
    registerBackgroundTask().catch(() => {});
    kick();
    let connected;
    const network = NetInfo.addEventListener(state => {
      if (state.isConnected && connected === false) sync(true).catch(() => {});
      else if (state.isConnected && connected !== true) kick();
      connected = state.isConnected;
    });
    const foreground = AppState.addEventListener('change', state => {
      if (state === 'active') {
        refresh().catch(() => {});
        kick();
      }
    });
    const poll = setInterval(() => {
      if (AppState.currentState === 'active') kick();
    }, 30000);
    return () => { observe(); network(); foreground.remove(); clearInterval(poll); };
  }, [session, kick, refresh, sync, clearSession]);
  useEffect(() => {
    if (!session || !view.retryAt) return;
    const timer = setTimeout(kick, Math.max(0, view.retryAt - Date.now()));
    return () => clearTimeout(timer);
  }, [session, view.retryAt, kick]);

  const enqueue = async changes => {
    const account = opened.current;
    if (!account) throw new Error('session');
    const queued = await queueChanges(account.db, account.phone, changes, Crypto.randomUUID);
    await refresh();
    if (queued) kick();
    return queued;
  };
  const clearRejected = async () => {
    const account = opened.current;
    if (!account) return;
    await clearRejectedChanges(account.db, account.phone);
    await refresh();
  };
  const authenticate = async (mode, fields) => {
    await open(await signIn(mode, fields));
    if (mode === 'sync') await sync(true);
  };
  const logout = async () => {
    await endSession();
    await forgetBackgroundTask().catch(() => {});
    clearSession();
  };
  const eraseAccount = async pin => {
    const account = opened.current;
    if (!account) throw new Error('session');
    await deleteAccount(account.phone, pin);
    setDeletedPhone(account.phone);
    await forgetBackgroundTask().catch(() => {});
    clearSession();
  };
  const shareCustomer = async (id, language) => {
    const account = await activeAccount();
    if (!account) throw new Error('session');
    if (!await syncLedger(account, { force: true })) throw new Error('network');
    const token = await currentSyncToken(account);
    return request('/share/customer/' + id, token, { language });
  };
  const exportBackup = async () => {
    const account = opened.current;
    if (!account) throw new Error('session');
    return backupLedger(account.db, account.phone);
  };
  const online = async (path, body) => {
    const account = await activeAccount();
    if (!account) throw new Error('session');
    return request(path, await currentSyncToken(account), body);
  };
  return { ...view, ready, storageError, boot, session, deletedPhone, authenticate, logout, eraseAccount, enqueue, clearRejected,
    retry: () => sync(true), shareCustomer, exportBackup,
    whatsappInbox: () => online('/whatsapp/inbox'), activity: () => online('/ledger/activity'), online,
    stale: view.oldest !== null && Date.now() - view.oldest >= oldEntryAge };
}
