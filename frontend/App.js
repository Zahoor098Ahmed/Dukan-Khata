import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator, AppState, BackHandler, Keyboard, KeyboardAvoidingView, Linking, Platform, Pressable,
  ScrollView, Share, StatusBar, StyleSheet, TextInput, View
} from 'react-native';
import { SafeAreaProvider, SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Crypto from 'expo-crypto';
import { Ionicons } from '@expo/vector-icons';
import { useTranslation } from 'react-i18next';
import i18n, { languages, rtl } from './src/i18n';
import { useLedger } from './src/ledger';
import { privacyUrl, sendVerificationCode } from './src/sync-runtime';
import { delta, digits, hasCustomerDues, isOptionalPhoneValid, localReport, money, monthKey, normalizePhone, partyType } from './src/math';
import { backup, excel, pdf, readBackup } from './src/files';
import { restoreOperations } from './src/backup-format';
import { permission, scheduleDaily, scheduleWeekly, watchReminderBanners, watchReminders } from './src/reminders';
import { Button, Copy, Direction, Field, FieldFocus, LedgerBackdrop, Row, palette, signs, styles } from './src/ui';
import Entry, { entryNote } from './src/Entry';
import LedgerHome, { monthLabel } from './src/LedgerHome';
import { IconTile, Journal, LedgerAction, LedgerDisclosure, LedgerEmpty, LedgerSection, LedgerTotal } from './src/LedgerPanels';
import AppNavbar from './src/AppNavbar';
import { FeedbackBanner, FeedbackDialog, UndoBanner } from './src/Feedback';
import WhatsAppInbox from './src/WhatsAppInbox';
import WhatsAppReminder from './src/WhatsAppReminder';
import WhatsAppBot from './src/WhatsAppBot';
import LedgerActivity from './src/LedgerActivity';
import { StaffAccessScreen, StaffShopScreen } from './src/Staff';

const preferenceKey = 'dukaan.preferences';
const undoDuration = 60_000;
const metrics = ['stock', 'sales', 'expenses', 'profit', 'receivable', 'payable', 'net'];
const sortDate = (a, b) => a.date.localeCompare(b.date) || a.clientId.localeCompare(b.clientId);
const operation = (collection, action, data, id = Crypto.randomUUID()) => ({ collection, action, data, clientId: id });

export default function App() {
  return <SafeAreaProvider><Shell /></SafeAreaProvider>;
}
function Shell() {
  const { t } = useTranslation();
  const ledger = useLedger();
  const data = ledger.data;
  const [prefs, setPrefs] = useState(null);
  const [stack, setStack] = useState([{ screen: 'home' }]);
  const [slide, setSlide] = useState(0);
  const [notice, setNotice] = useState(null);
  const [dialog, setDialog] = useState(null);
  const [reminderBanner, setReminderBanner] = useState(null);
  const [busy, setBusy] = useState(false);
  const [authMode, setAuthMode] = useState('login');
  const [authMessage, setAuthMessage] = useState('');
  const [verification, setVerification] = useState(null);
  const [keyboardVisible, setKeyboardVisible] = useState(() => Keyboard.isVisible());
  const { bottom } = useSafeAreaInsets();
  const scrollView = useRef(null);
  const scrollOffset = useRef(0);
  const working = useRef(false);
  const route = stack.at(-1);
  const dir = rtl(i18n.language);
  const account = ledger.session;
  const reminderState = account && prefs?.reminders?.[account.phone];
  const transactionSignature = JSON.stringify(data.transactions);
  const customerDues = hasCustomerDues(data.transactions);

  const showFocusedField = useCallback(() => {
    if (!Keyboard.isVisible()) return;
    requestAnimationFrame(() => {
      const scroll = scrollView.current;
      const viewport = scroll?.getNativeScrollRef();
      const field = TextInput.State.currentlyFocusedInput();
      if (!viewport || !field) return;
      viewport.measureInWindow((_, top, width, height) => {
        if (!height) return;
        field.measureInWindow((fieldX, fieldTop, fieldWidth, fieldHeight) => {
          if (!fieldHeight || scroll !== scrollView.current || !Keyboard.isVisible() ||
              field !== TextInput.State.currentlyFocusedInput()) return;
          const keyboardTop = Keyboard.metrics()?.screenY;
          const visibleBottom = keyboardTop > 0 ? Math.min(top + height, keyboardTop) : top + height;
          const overlap = fieldTop + fieldHeight + 12 - visibleBottom;
          if (overlap > 0) scroll.scrollTo({ y: scrollOffset.current + overlap, animated: true });
        });
      });
    });
  }, []);
  useEffect(() => {
    const opening = Platform.OS === 'ios' ? Keyboard.addListener('keyboardWillShow', () => setKeyboardVisible(true)) : null;
    const shown = Keyboard.addListener('keyboardDidShow', () => {
      setKeyboardVisible(true);
      showFocusedField();
    });
    const hidden = Keyboard.addListener('keyboardDidHide', () => setKeyboardVisible(false));
    return () => { opening?.remove(); shown.remove(); hidden.remove(); };
  }, [showFocusedField]);
  useEffect(() => { scrollOffset.current = 0; }, [route.screen]);

  useEffect(() => {
    AsyncStorage.getItem(preferenceKey).then(raw => {
      const saved = raw ? JSON.parse(raw) : {};
      if (saved.language) i18n.changeLanguage(saved.language);
      setPrefs(saved);
    }).catch(() => setPrefs({}));
  }, []);
  useEffect(() => {
    if (!prefs || !account || !reminderState?.daily) return;
    const schedule = () => scheduleDaily(true, JSON.parse(transactionSignature), t).catch(() => {});
    schedule();
    const state = AppState.addEventListener('change', value => { if (value === 'active') schedule(); });
    return () => state.remove();
  }, [prefs?.language, reminderState?.daily, transactionSignature, account, t]);
  useEffect(() => {
    if (!account || !prefs) return;
    scheduleWeekly(Boolean(reminderState?.weekly && customerDues), t).catch(() => {});
  }, [account, prefs, reminderState?.weekly, customerDues, t]);
  const openReminder = useCallback(destination => {
    setReminderBanner(null);
    setStack([
      { screen: 'home' }, destination === 'customers' ? { screen: 'list', group: 'customers' } : { screen: 'report' }
    ]);
  }, []);
  useEffect(() => {
    setReminderBanner(null);
    if (!account || !prefs?.onboarded) return;
    const stopOpening = watchReminders(openReminder);
    const stopBanners = watchReminderBanners(setReminderBanner);
    return () => { stopOpening(); stopBanners(); };
  }, [account, prefs?.onboarded, openReminder]);
  useEffect(() => {
    if (!reminderBanner || keyboardVisible || dialog) return;
    const timer = setTimeout(() => setReminderBanner(null), 12000);
    return () => clearTimeout(timer);
  }, [reminderBanner, keyboardVisible, dialog]);
  useEffect(() => {
    if (!ledger.deletedPhone) return;
    setPrefs(current => {
      if (!current?.reminders || !Object.hasOwn(current.reminders, ledger.deletedPhone)) return current;
      const reminders = { ...current.reminders };
      delete reminders[ledger.deletedPhone];
      return { ...current, reminders };
    });
    if (!account) Promise.allSettled([scheduleDaily(false, [], t), scheduleWeekly(false, t)]);
  }, [ledger.deletedPhone, account, t]);
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(null), notice.until - Date.now());
    return () => clearTimeout(timer);
  }, [notice]);
  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (verification) {
        setVerification(null);
        setAuthMessage('');
        return true;
      }
      if (stack.length <= 1) return false;
      pop();
      return true;
    });
    return () => sub.remove();
  }, [stack.length, verification]);

  async function updatePrefs(patch) {
    const next = { ...prefs, ...patch };
    await AsyncStorage.setItem(preferenceKey, JSON.stringify(next));
    setPrefs(next);
    if (patch.language) await i18n.changeLanguage(patch.language);
  }
  const push = next => setStack(old => [...old, next]);
  const pop = () => setStack(old => old.length > 1 ? old.slice(0, -1) : old);
  const tab = screen => setStack(screen === 'home' ? [{ screen }] : [{ screen: 'home' }, { screen }]);
  const entry = (type, party, original) => push({ screen: 'entry', type, party, original });
  const showFeedback = (title, tone = 'info') => {
    Keyboard.dismiss();
    setDialog({ title, tone, confirmText: t('continue') });
  };
  const confirm = (label, action, { tone = 'confirm', message, confirmLabel = 'confirm' } = {}) => {
    Keyboard.dismiss();
    setDialog({
      title: t(label), tone, message, confirmText: t(confirmLabel), cancelText: t('cancel'),
      onConfirm: () => { setDialog(null); run(action); }
    });
  };
  const run = async (task, onError) => {
    if (working.current) return;
    working.current = true;
    setBusy(true);
    try { await task(); }
    catch (error) {
      const known = ['invalid', 'credentials', 'duplicate', 'session', 'network', 'needPhone', 'notificationPermission',
        'backupTooLarge', 'pdfCreateFailed', 'pdfShareFailed', 'verificationRequired', 'wrongCode',
        'verificationUnavailable', 'tryLater', 'accountDeleted', 'staffLimit', 'staffInviteInvalid', 'staffAccessUnavailable',
        'whatsappReminderUnavailable'];
      const message = t(known.includes(error.message) ? error.message : 'server');
      if (onError) onError(message);
      else showFeedback(message, 'error');
    } finally { working.current = false; setBusy(false); }
  };
  const showSaved = change => setNotice({ change, until: Date.now() + undoDuration });
  const undo = () => {
    if (!notice?.change || Date.now() > notice.until) return;
    run(async () => { await ledger.enqueue([notice.change]); setNotice(null); });
  };
  async function commit(payload) {
    const original = route.original;
    const change = operation('transactions', original ? 'edit' : 'create', payload, original?.clientId);
    await ledger.enqueue([change]);
    showSaved(operation('transactions', original ? 'edit' : 'delete', original, change.clientId));
    pop();
  }
  async function commitPerson(fields) {
    const change = operation(route.group, route.original ? 'edit' : 'create', fields, route.original?.clientId);
    await ledger.enqueue([change]);
    showSaved(operation(route.group, route.original ? 'edit' : 'delete', route.original, change.clientId));
    if (route.draft) {
      setStack(old => [...old.slice(0, -2), { screen: 'entry', ...route.draft, party: change.clientId }]);
    } else pop();
  }
  async function removeFromLedger(collection, row) {
    await ledger.enqueue([operation(collection, 'delete', undefined, row.clientId)]);
    showSaved(operation(collection, 'edit', row, row.clientId));
  }
  async function whatsapp(person, group, balance, entries) {
    const phone = normalizePhone(person.phone || '');
    if (!/^923\d{9}$/.test(phone)) throw new Error('needPhone');
    const paid = entries.find(item => item.type === 'payment_made')?.amount || 0;
    await Linking.openURL('https://wa.me/' + phone + '?text=' + encodeURIComponent(t(
      group === 'customers' ? 'owedMessage' : 'paidMessage',
      { name: person.name, amount: money(balance), paid: money(paid) }
    )));
  }
  async function setReminder(key) {
    const enabled = !reminderState?.[key];
    if (enabled && !await permission()) throw new Error('notificationPermission');
    if (key === 'weekly') await scheduleWeekly(enabled && customerDues, t);
    else await scheduleDaily(enabled, data.transactions, t);
    await updatePrefs({ reminders: { ...prefs.reminders, [account.phone]: { ...reminderState, [key]: enabled } } });
  }
  async function logout() {
    await ledger.logout();
    setStack([{ screen: 'home' }]);
    setNotice(null);
    await Promise.allSettled([scheduleDaily(false, [], t), scheduleWeekly(false, t)]);
  }
  async function signIn(fields) {
    try { await ledger.authenticate(authMode, fields); }
    catch (error) {
      if (error.message !== 'verificationRequired') throw error;
      openVerification('verify', fields);
    }
    setAuthMessage('');
  }
  function openVerification(mode, fields = {}) {
    setAuthMessage('');
    setVerification({ mode, phone: fields.phone || account?.phone || '', pin: fields.pin || '', locked: Boolean(account) });
  }
  const openPrivacy = privacyUrl ? () => run(() => Linking.openURL(privacyUrl)) : undefined;
  const backupNow = () => run(async () => backup(await ledger.exportBackup()));
  const selectLanguage = id => run(async () => {
    await updatePrefs({ language: id });
    if (route.screen === 'language') pop();
  });
  const homeMonth = monthKey();
  const homeTotals = useMemo(() => localReport(data.transactions, homeMonth), [data.transactions, homeMonth]);
  const languageList = <LedgerSection title={t('language')}>
    {languages.map(([id, label], index) => <LedgerAction key={id} icon="globe-outline" first={index === 0}
      selected={prefs?.language === id} onPress={() => selectLanguage(id)}>{label}</LedgerAction>)}
  </LedgerSection>;

  let title = '', content;
  let showBack = Boolean(account && stack.length > 1);
  if (!prefs || !ledger.ready) {
    content = <ActivityIndicator size="large" color={palette.green} />;
  } else if (ledger.storageError) {
    content = <><Copy>{t('storageError')}</Copy>
      <Button icon="reload-outline" onPress={ledger.boot}>{t('retry')}</Button></>;
  } else if (!prefs.language || route.screen === 'language') content = languageList;
  else if (!prefs.onboarded) {
    const cards = [['onboardCredit', 'people-outline', 'arrow-down-outline'],
      ['onboardStock', 'cube-outline', 'arrow-up-outline'], ['onboardReport', 'bar-chart-outline', 'calculator-outline']];
    const [label, hero, sub] = cards[slide];
    const done = () => run(() => updatePrefs({ onboarded: true }));
    content = <>
      <View style={layout.onboarding}>
        <LedgerBackdrop />
        <View accessible={false} style={layout.onboardingFigure}>
          <Ionicons name={hero} size={72} color={palette.accent} />
          <View style={layout.onboardingBadge}><Ionicons name={sub} size={26} color={palette.green} /></View>
        </View>
        <Copy style={[styles.display, { color: palette.white }]}>{t(label)}</Copy>
      </View>
      <Button icon="arrow-forward-outline" kind="solid" onPress={slide === 2 ? done : () => setSlide(slide + 1)}>
        {t(slide === 2 ? 'continue' : 'next')}
      </Button>
      {slide < 2 && <Button icon="play-skip-forward-outline" onPress={done}>{t('skip')}</Button>}
    </>;
  } else if (verification) {
    showBack = true;
    content = <VerificationForm t={t} initial={verification} busy={busy} error={authMessage}
      onSend={(number, done) => run(async () => {
        await sendVerificationCode(number);
        setAuthMessage('');
        done();
      }, setAuthMessage)}
      onSubmit={fields => run(async () => {
        await ledger.authenticate(verification.mode, fields);
        setAuthMessage('');
        setVerification(null);
        setStack([{ screen: 'home' }]);
      }, setAuthMessage)} />;
  } else if (!account) {
    showBack = route.screen === 'language';
    content = <Auth key={authMode} t={t} mode={authMode} busy={busy} error={authMessage}
      onSubmit={fields => run(() => signIn(fields), setAuthMessage)}
      onMode={() => { setAuthMode(authMode === 'login' ? 'register' : 'login'); setAuthMessage(''); }}
      onRecover={authMode === 'login' ? fields => openVerification('recover', fields) : undefined}
      onPrivacy={openPrivacy}
      onLanguage={() => push({ screen: 'language' })} />;
  } else switch (route.screen) {
    case 'syncLogin':
      content = <Auth mode="sync" lockedPhone={account.phone} t={t} busy={busy} error={authMessage}
        onSubmit={fields => run(async () => {
          try { await ledger.authenticate('sync', fields); }
          catch (error) {
            if (error.message !== 'verificationRequired') throw error;
            openVerification('verify', fields);
            return;
          }
          setAuthMessage('');
          pop();
        }, setAuthMessage)} onRecover={fields => openVerification('recover', fields)} />;
      break;
    case 'deleteAccount':
      title = t('deleteAccount');
      content = <DeleteAccountForm t={t} busy={busy} onSubmit={pin => confirm('deleteAccount', async () => {
          await ledger.eraseAccount(pin);
          setStack([{ screen: 'home' }]);
          setNotice(null);
          showFeedback(t('accountDeleted'), 'success');
        }, { tone: 'danger', message: t('deleteAccountWarning'), confirmLabel: 'deleteAccount' })} />;
      break;
    case 'home':
      content = <LedgerHome totals={homeTotals}
        onCustomers={() => push({ screen: 'list', group: 'customers' })}
        onSuppliers={() => push({ screen: 'list', group: 'suppliers' })}
        onReport={() => tab('report')} onCredit={() => entry('credit_given')}
        onStock={() => push({ screen: 'stock' })} onSale={() => entry('sale')} />;
      break;
    case 'stock':
      title = t('stockEntry');
      content = <LedgerSection>
        <LedgerAction first icon="cash-outline" onPress={() => entry('cash_stock')}>{t('cash_stock')}</LedgerAction>
        <LedgerAction icon="cube-outline" tone="gold" onPress={() => entry('stock_credit')}>{t('stock_credit')}</LedgerAction>
      </LedgerSection>;
      break;
    case 'list':
      title = t(route.group);
      content = <People key={route.group} t={t} group={route.group} data={data}
        onAdd={() => push({ screen: 'person', group: route.group })}
        onPerson={person => push({ screen: 'detail', group: route.group, person: person.clientId })} />;
      break;
    case 'person':
      title = t(route.original ? 'edit' : 'add');
      content = <PersonForm key={route.original?.clientId || route.group} t={t} route={route} busy={busy}
        onCommit={fields => run(() => commitPerson(fields))} />;
      break;
    case 'detail': {
      const group = route.group;
      const person = data[group].find(row => row.clientId === route.person);
      if (!person) { content = <Copy>{t('empty')}</Copy>; break; }
      const entries = data.transactions.filter(row => row.party === person.clientId && partyType(row.type) === group).sort(sortDate);
      let balance = 0;
      const history = entries.map(row => ({ ...row, balance: balance += delta(row.type, row.amount) })).reverse();
      const [credit, paid] = group === 'customers' ? ['credit_given', 'payment_received'] : ['stock_credit', 'payment_made'];
      const payable = group === 'suppliers';
      const hasWhatsAppNumber = Boolean(person.phone?.trim()) && isOptionalPhoneValid(person.phone);
      title = person.name;
      content = <>
        <LedgerTotal label={t('balance')} value={balance} caption={t(group)}
          detail={person.phone} icon={signs[group]} negative={payable ? balance > 0 : balance < 0} />
        <Row>
          <Button style={{ flex: 1 }} icon={signs[credit]} kind="solid" onPress={() => entry(credit, person.clientId)}>{t(credit)}</Button>
          <Button style={{ flex: 1 }} icon={signs[paid]} onPress={() => entry(paid, person.clientId)}>{t(paid)}</Button>
        </Row>
        <LedgerSection>
          <LedgerAction first icon="logo-whatsapp" onPress={() => hasWhatsAppNumber
            ? run(() => whatsapp(person, group, balance, history))
            : push({ screen: 'person', group, original: person })}>
            {t(hasWhatsAppNumber ? (payable ? 'supplierMessage' : 'remind') : 'addWhatsAppNumber')}
          </LedgerAction>
          {!payable && hasWhatsAppNumber && <WhatsAppReminder key={person.clientId} person={person}
            online={ledger.online} busy={busy} run={run} confirm={confirm} />}
          <LedgerDisclosure title={t('settings')} icon="ellipsis-horizontal-outline">
            {!payable && <LedgerAction icon="link-outline" disabled={busy} onPress={() => run(async () => {
              const { url } = await ledger.shareCustomer(person.clientId, i18n.language);
              await Share.share({ message: url });
            })}>{t('shareLink')}</LedgerAction>}
            <LedgerAction icon="create-outline" onPress={() => push({ screen: 'person', group, original: person })}>{t('edit')}</LedgerAction>
            <LedgerAction icon="trash-outline" tone="red" onPress={() => confirm('deleteParty', async () => {
              await removeFromLedger(group, person);
              pop();
            }, { tone: 'danger' })}>{t('delete')}</LedgerAction>
          </LedgerDisclosure>
        </LedgerSection>
        <LedgerSection title={t('history')}>
          <Journal rows={history} t={t} formatNote={entryNote}
            onEdit={row => entry(row.type, person.clientId, row)}
            onDelete={row => confirm('deleteEntry', () => removeFromLedger('transactions', row), { tone: 'danger' })} />
        </LedgerSection>
      </>;
      break;
    }
    case 'entry':
      title = t(route.type);
      content = <Entry key={[route.type, route.party, route.original?.clientId].join('/')} route={route} ledger={data}
        busy={busy} onCommit={payload => run(() => commit(payload))}
        onPerson={(group, draft, name) => push({ screen: 'person', group, draft, name })} />;
      break;
    case 'expense':
      title = t('expense');
      content = <>
        <LedgerTotal label={t('expenses')} value={homeTotals.expenses} caption={monthLabel(monthKey(), i18n.language)}
          icon={signs.expense} negative={homeTotals.expenses > 0} />
        <Button icon={signs.expense} kind="solid" onPress={() => entry('expense')}>{'+ ' + t('expense')}</Button>
        <LedgerSection title={t('history')}>
          <Journal rows={data.transactions.filter(row => !row.party).sort(sortDate).reverse()} t={t} formatNote={entryNote}
            onEdit={row => entry(row.type, null, row)}
            onDelete={row => confirm('deleteEntry', () => removeFromLedger('transactions', row), { tone: 'danger' })} />
        </LedgerSection>
      </>;
      break;
    case 'report':
      title = t('report');
      content = <Report t={t} data={data} busy={busy} dir={dir} run={run} />;
      break;
    case 'staff':
      title = t('staffAccess');
      content = <StaffAccessScreen online={ledger.online} run={run} busy={busy} confirm={confirm}
        openShop={shop => push({ screen: 'staffShop', shop })} />;
      break;
    case 'staffShop':
      title = route.shop.phone;
      content = <StaffShopScreen shop={route.shop} online={ledger.online}
        addEntry={(type, data) => push({ screen: 'staffEntry', shop: route.shop, type, data, id: Crypto.randomUUID() })} />;
      break;
    case 'staffEntry':
      title = t(route.type);
      content = <Entry key={route.id} route={route} ledger={route.data} busy={busy}
        onCommit={data => run(async () => {
          await ledger.online('/staff/shops/' + route.shop.id + '/entries', { clientId: route.id, data });
          pop();
        })} />;
      break;
    case 'activity':
      title = t('activity');
      content = <LedgerActivity load={ledger.activity} />;
      break;
    case 'whatsappInbox':
      title = t('whatsappInbox');
      content = <WhatsAppInbox load={ledger.whatsappInbox} contacts={[...data.customers, ...data.suppliers]} />;
      break;
    case 'whatsappBot':
      title = t('whatsappBot');
      content = <WhatsAppBot online={ledger.online} busy={busy} run={run} confirm={confirm} />;
      break;
    case 'settings':
      title = t('settings');
      content = <>
        <LedgerSection>
          <LedgerAction first icon="globe-outline" detail={languages.find(([id]) => id === i18n.language)?.[1]}
            onPress={() => push({ screen: 'language' })}>{t('language')}</LedgerAction>
          <LedgerAction icon="notifications-outline" checked={Boolean(reminderState?.daily)} disabled={busy}
            onPress={() => run(() => setReminder('daily'))}>{t('daily')}</LedgerAction>
          <LedgerAction icon="calendar-outline" checked={Boolean(reminderState?.weekly)} disabled={busy}
            onPress={() => run(() => setReminder('weekly'))}>{t('weekly')}</LedgerAction>
          <LedgerAction icon="logo-whatsapp" onPress={() => push({ screen: 'whatsappInbox' })}>
            {t('whatsappInbox')}
          </LedgerAction>
          <LedgerAction icon="chatbubble-ellipses-outline" onPress={() => push({ screen: 'whatsappBot' })}>
            {t('whatsappBot')}
          </LedgerAction>
          <LedgerAction icon="time-outline" onPress={() => push({ screen: 'activity' })}>{t('activity')}</LedgerAction>
          <LedgerAction icon="people-outline" onPress={() => push({ screen: 'staff' })}>{t('staffAccess')}</LedgerAction>
        </LedgerSection>
        <LedgerSection>
          <LedgerAction first icon="save-outline" tone="gold" disabled={busy} onPress={backupNow}>{t('backupNow')}</LedgerAction>
          <LedgerAction icon="cloud-download-outline" disabled={busy} onPress={() => run(async () => {
            const imported = await readBackup();
            if (!imported) return;
            const changes = restoreOperations(imported, data);
            if (!changes.length) {
              showFeedback(t('backupAlreadyRestored'));
              return;
            }
            confirm('restore', async () => {
              if (await ledger.enqueue(changes)) showSaved(null);
              else showFeedback(t('backupAlreadyRestored'));
            });
          })}>{t('restore')}</LedgerAction>
          {ledger.rejected > 0 && <LedgerAction icon="trash-outline" tone="red" detail={t('blocked')}
            onPress={() => confirm('clearRejected', ledger.clearRejected, { tone: 'danger' })}>{t('clearRejected')}</LedgerAction>}
        </LedgerSection>
        <LedgerEmpty icon="shield-checkmark-outline">{t('safety')}</LedgerEmpty>
        <LedgerSection>
          {openPrivacy && <LedgerAction first icon="shield-checkmark-outline" onPress={openPrivacy}>{t('privacyPolicy')}</LedgerAction>}
          <LedgerAction first={!openPrivacy} icon="log-out-outline" onPress={() => confirm('logout', logout)}>{t('logout')}</LedgerAction>
          <LedgerAction icon="trash-outline" tone="red" onPress={() => push({ screen: 'deleteAccount' })}>
            {t('deleteAccount')}
          </LedgerAction>
        </LedgerSection>
      </>;
      break;
  }
  const navVisible = Boolean(!verification && !keyboardVisible && account && prefs?.onboarded &&
    ['home', 'report', 'expense', 'settings'].includes(route.screen));

  return <Direction.Provider value={dir}><KeyboardAvoidingView style={layout.safe} behavior="padding">
    <SafeAreaView style={layout.safe} edges={['top', 'left', 'right']}>
    <StatusBar barStyle="dark-content" />
    <View style={layout.shell}>
      <Row style={layout.header}>
        {showBack || route.screen === 'language' ? <Pressable accessibilityLabel={t('back')} accessibilityRole="button"
          onPress={verification ? () => { setVerification(null); setAuthMessage(''); } : pop}
          style={[styles.iconBox, { backgroundColor: palette.white }]}>
          <Ionicons name={dir ? 'arrow-forward' : 'arrow-back'} color={palette.deep} size={26} />
        </Pressable> : <View style={layout.shopMark}>
          <Ionicons name="storefront-outline" color={palette.accent} size={28} />
        </View>}
        <Copy numberOfLines={2} style={[layout.brand, { flex: 1 }]}>{title || t('brand')}</Copy>
      </Row>
      {!!account && !verification && <SyncStatus ledger={ledger} t={t} backupNow={backupNow}
        onError={() => showFeedback(t('storageError'), 'error')}
        onVerify={() => openVerification('verify')}
        onLogin={() => { setAuthMessage(''); push({ screen: 'syncLogin' }); }} />}
      <ScrollView key={verification?.mode || route.screen} ref={scrollView} style={layout.scrollArea} contentContainerStyle={layout.scroll}
        keyboardShouldPersistTaps="handled" keyboardDismissMode={Platform.OS === 'ios' ? 'interactive' : 'on-drag'}
        scrollEventThrottle={16} onScroll={event => { scrollOffset.current = event.nativeEvent.contentOffset.y; }}>
        <FieldFocus.Provider value={showFocusedField}>{content}</FieldFocus.Provider>
      </ScrollView>
      {notice && account && !keyboardVisible && (notice.change
        ? <UndoBanner title={t('saved')} action={t('undo')} onAction={undo} disabled={busy}
          until={notice.until} duration={undoDuration} style={layout.toast} />
        : <FeedbackBanner tone="success" title={t('saved')} style={layout.toast} />)}
      {navVisible && <AppNavbar currentTab={route.screen} onTab={tab} t={t} />}
      {!keyboardVisible && bottom > 0 && <View style={{ height: bottom }} />}
      {reminderBanner && account && !keyboardVisible && !dialog &&
        <FeedbackBanner tone="reminder" title={reminderBanner.title || t('brand')} message={reminderBanner.message}
          action={t(reminderBanner.destination)} onAction={() => openReminder(reminderBanner.destination)}
          onClose={() => setReminderBanner(null)} closeLabel={t('cancel')} style={layout.reminderBanner} />}
    </View>
    <FeedbackDialog dialog={dialog} dismiss={() => setDialog(null)} />
    </SafeAreaView>
  </KeyboardAvoidingView></Direction.Provider>;
}

function SyncStatus({ ledger, t, backupNow, onLogin, onVerify, onError }) {
  const [retrying, setRetrying] = useState(false);
  const failed = ledger.failures >= 3;
  const pending = ledger.pending > 0;
  const authRequired = ['session', 'credentials'].includes(ledger.error);
  const key = failed ? 'syncFailed' : pending ? 'syncPendingCount' : 'syncSaved';
  const shade = failed ? palette.blush : pending ? palette.warm : palette.accentSoft;
  const icon = failed ? 'alert-circle-outline' : pending ? 'cloud-offline-outline' : 'checkmark-circle-outline';
  const retry = async () => {
    setRetrying(true);
    try { await ledger.retry(); }
    catch { onError(); }
    finally { setRetrying(false); }
  };
  return <View style={[layout.pending, { backgroundColor: shade }]}>
    <Row>
      <Ionicons name={icon} color={failed ? palette.red : palette.deep} size={20} />
      <Copy accessibilityLiveRegion="polite" style={{ flex: 1, fontSize: 14 }}>
        {t(key, { count: ledger.pending })}
      </Copy>
      {failed && <Button icon="reload-outline" disabled={retrying} onPress={retry}>{t('retry')}</Button>}
    </Row>
    {authRequired && <Button icon="log-in-outline" onPress={onLogin}>{t('sync')}</Button>}
    {ledger.error === 'verificationRequired' &&
      <Button icon="shield-checkmark-outline" onPress={onVerify}>{t('verifyPhone')}</Button>}
    {ledger.stale && <>
      <Copy style={styles.muted}>{t('syncReminder')}</Copy>
      <Button icon="save-outline" onPress={backupNow}>{t('backupNow')}</Button>
    </>}
  </View>;
}
function Auth({ mode, lockedPhone, t, busy, error, onSubmit, onMode, onLanguage, onRecover, onPrivacy }) {
  const [phone, setPhone] = useState(lockedPhone || '');
  const [pin, setPin] = useState('');
  return <>
    <Row style={layout.formBanner}>
      <LedgerBackdrop />
      <IconTile icon={mode === 'register' ? 'storefront-outline' : 'lock-closed-outline'} tone="accent" />
      <Copy style={[styles.section, { color: palette.white, flex: 1 }]}>{t(mode)}</Copy>
    </Row>
    <View style={styles.panel}>
      <Field label={t('phone')} icon="call-outline" placeholder="03XX XXXXXXX" value={phone} onChangeText={setPhone}
        editable={!lockedPhone} keyboardType="phone-pad" maxLength={22} />
      <Field label={t('pin')} icon="key-outline" value={pin} onChangeText={value => setPin(digits(value).replace(/\D/g, '').slice(0, 4))}
        keyboardType="number-pad" secureTextEntry />
      {!!error && <Copy accessibilityLiveRegion="polite" style={{ color: palette.red }}>{error}</Copy>}
      <Button icon="lock-closed-outline" kind="solid" disabled={busy || pin.length !== 4 || !phone.trim()}
        onPress={() => onSubmit({ phone, pin })}>{t(mode)}</Button>
    </View>
    {(onMode || onLanguage || onRecover || onPrivacy) && <LedgerSection>
      {onMode && <LedgerAction first icon="person-circle-outline" onPress={onMode}>{t(mode === 'login' ? 'register' : 'login')}</LedgerAction>}
      {onRecover && <LedgerAction first={!onMode} icon="key-outline" onPress={() => onRecover({ phone })}>{t('recoverPin')}</LedgerAction>}
      {onLanguage && <LedgerAction first={!onMode && !onRecover} icon="globe-outline" onPress={onLanguage}>{t('language')}</LedgerAction>}
      {onPrivacy && <LedgerAction first={!onMode && !onRecover && !onLanguage} icon="shield-checkmark-outline"
        onPress={onPrivacy}>{t('privacyPolicy')}</LedgerAction>}
    </LedgerSection>}
  </>;
}

function VerificationForm({ t, initial, busy, error, onSend, onSubmit }) {
  const [phone, setPhone] = useState(initial.phone);
  const [pin, setPin] = useState(initial.pin);
  const [code, setCode] = useState('');
  const [sentFor, setSentFor] = useState(null);
  const recovery = initial.mode === 'recover';
  const normalized = normalizePhone(phone);
  const validPhone = /^923\d{9}$/.test(normalized);
  return <>
    <Row style={layout.formBanner}>
      <LedgerBackdrop /><IconTile icon="shield-checkmark-outline" tone="accent" />
      <Copy style={[styles.section, { color: palette.white, flex: 1 }]}>{t(recovery ? 'recoverPin' : 'verifyPhone')}</Copy>
    </Row>
    <View style={styles.panel}>
      <Field label={t('phone')} icon="call-outline" value={phone} onChangeText={value => { setPhone(value); setCode(''); }}
        editable={!initial.locked && (recovery || !initial.phone)} keyboardType="phone-pad" maxLength={22} />
      <Button icon="chatbubble-outline" disabled={busy || !validPhone}
        onPress={() => onSend(phone, () => setSentFor(normalized))}>{t('sendCode')}</Button>
      {sentFor === normalized && <Copy style={{ color: palette.green }}>{t('codeSent')}</Copy>}
      <Field label={t('smsCode')} value={code} onChangeText={value => setCode(digits(value).replace(/\D/g, '').slice(0, 10))}
        keyboardType="number-pad" autoComplete="sms-otp" textContentType="oneTimeCode" />
      <Field label={t(recovery ? 'newPin' : 'pin')} icon="lock-closed-outline" value={pin}
        onChangeText={value => setPin(digits(value).replace(/\D/g, '').slice(0, 4))}
        keyboardType="number-pad" secureTextEntry />
      {!!error && <Copy accessibilityLiveRegion="polite" style={{ color: palette.red }}>{error}</Copy>}
      <Button kind="solid" icon="checkmark-circle-outline" disabled={busy || !validPhone || pin.length !== 4 || code.length < 4}
        onPress={() => onSubmit({ phone, pin, code })}>{t('confirm')}</Button>
    </View>
  </>;
}

function DeleteAccountForm({ t, busy, onSubmit }) {
  const [pin, setPin] = useState('');
  return <View style={styles.panel}>
    <Copy>{t('deleteAccountWarning')}</Copy>
    <Field label={t('pin')} icon="lock-closed-outline" value={pin}
      onChangeText={value => setPin(digits(value).replace(/\D/g, '').slice(0, 4))}
      keyboardType="number-pad" secureTextEntry />
    <Button icon="trash-outline" kind="danger" disabled={busy || pin.length !== 4}
      onPress={() => onSubmit(pin)}>{t('deleteAccount')}</Button>
  </View>;
}
function PersonForm({ t, route, busy, onCommit }) {
  const [name, setName] = useState(route.original?.name || route.name || '');
  const [phone, setPhone] = useState(route.original?.phone || '');
  const [review, setReview] = useState(false);
  const normalized = normalizePhone(phone);
  const icon = route.group === 'suppliers' ? 'cube-outline' : 'person-outline';
  if (review) return <>
    <Row style={styles.panel}>
      <IconTile icon={icon} tone="gold" />
      <View style={{ flex: 1 }}>
        <Copy style={styles.muted}>{t('review')}</Copy>
        <Copy style={styles.section}>{name.trim()}</Copy>
        {!!normalized && <Copy>{normalized}</Copy>}
      </View>
    </Row>
    <Button icon="checkmark-circle-outline" kind="solid" disabled={busy}
      onPress={() => onCommit({ name: name.trim(), phone: normalized })}>{t('confirm')}</Button>
    <Button icon="create-outline" onPress={() => setReview(false)}>{t('edit')}</Button>
  </>;
  return <>
    <View style={styles.panel}>
      <Row><IconTile icon={icon} tone="accent" /><Copy style={styles.section}>{t(route.group)}</Copy></Row>
      <Field label={t('name')} icon="person-outline" value={name} onChangeText={setName} maxLength={80} />
      <Field label={t('optionalPhone')} icon="call-outline" value={phone} onChangeText={setPhone} keyboardType="phone-pad" maxLength={22} />
    </View>
    <Button icon="checkmark-circle-outline" kind="solid"
      disabled={!name.trim() || !isOptionalPhoneValid(phone)} onPress={() => setReview(true)}>{t('review')}</Button>
  </>;
}
function People({ t, group, data, onAdd, onPerson }) {
  const [query, setQuery] = useState('');
  const history = new Map();
  for (const row of data.transactions) {
    if (partyType(row.type) !== group) continue;
    const previous = history.get(row.party) || { total: 0, date: '' };
    history.set(row.party, { total: previous.total + delta(row.type, row.amount),
      date: row.date > previous.date ? row.date : previous.date });
  }
  const found = data[group].filter(person => query.trim().length < 2 ||
    person.name.toLowerCase().includes(query.trim().toLowerCase()))
    .sort((a, b) => (history.get(b.clientId)?.date || '').localeCompare(history.get(a.clientId)?.date || '') ||
      a.name.localeCompare(b.name));
  return <>
    <View style={[styles.panel, { backgroundColor: palette.accentSoft }]}>
      <Field label={t('find')} icon="search-outline" value={query} onChangeText={setQuery} maxLength={80} />
      <Button icon="person-add-outline" kind="solid" onPress={onAdd}>{t('add')}</Button>
    </View>
    <LedgerSection>
      {!found.length && <LedgerEmpty>{t('empty')}</LedgerEmpty>}
      {found.map((person, index) => <LedgerAction key={person.clientId} first={index === 0}
        icon={group === 'suppliers' ? 'cube-outline' : 'person-outline'} tone={group === 'suppliers' ? 'red' : undefined}
        detail={person.phone} trailing={money(history.get(person.clientId)?.total || 0)} onPress={() => onPerson(person)}>
        {person.name}
      </LedgerAction>)}
    </LedgerSection>
  </>;
}
function Report({ t, data, busy, dir, run }) {
  const [month, setMonth] = useState(monthKey);
  const result = useMemo(() => localReport(data.transactions, month), [data.transactions, month]);
  const date = monthLabel(month, i18n.language);
  const activity = [['sales', palette.green], ['stock', '#9A652D'], ['expenses', palette.red]];
  const scale = Math.max(1, ...activity.map(([key]) => result[key]));
  const move = step => {
    const [year, number] = month.split('-').map(Number);
    const target = monthKey(new Date(Date.UTC(year, number - 1 + step, 1)));
    if (target >= '1900-01' && target <= '2099-12') setMonth(target);
  };
  const rows = metrics.map(key => [t(key), result[key]]);
  const summary = t('summary', { profit: money(result.profit), receivable: money(result.receivable) });
  return <>
    <Row style={layout.period}>
      <Button style={{ width: 56 }} label={t('previous')} icon={dir ? 'chevron-forward' : 'chevron-back'} onPress={() => move(-1)} />
      <Copy style={layout.periodLabel}>{date}</Copy>
      <Button style={{ width: 56 }} label={t('following')} icon={dir ? 'chevron-back' : 'chevron-forward'} onPress={() => move(1)} />
    </Row>
    <LedgerTotal label={t('profit')} value={result.profit} icon="stats-chart-outline" negative={result.profit < 0} />
    <View style={styles.panel}>
      {activity.map(([key, color]) => <View key={key} style={{ gap: 6 }}>
        <Row>
          <Copy style={{ flex: 1, fontWeight: '700' }}>{t(key)}</Copy>
          <Copy style={[layout.ledgerAmount, { color }]}>{money(result[key])}</Copy>
        </Row>
        <View accessible={false} style={[layout.chartTrack, { alignItems: dir ? 'flex-end' : 'flex-start' }]}>
          <View style={[layout.chartFill, { backgroundColor: color, width: (result[key] / scale * 100) + '%' }]} />
        </View>
      </View>)}
    </View>
    <View style={styles.panel}>{['receivable', 'payable', 'net'].map(key => <Row key={key} style={key === 'net' ? layout.runningBalance : undefined}>
      <Copy style={{ flex: 1 }}>{t(key)}</Copy>
      <Copy style={[layout.ledgerAmount, { color: key === 'payable' || result[key] < 0 ? palette.red : palette.green }]}>
        {money(result[key])}
      </Copy>
    </Row>)}</View>
    <LedgerEmpty icon="information-circle-outline">{summary}</LedgerEmpty>
    <LedgerSection>
      <LedgerAction first icon="document-text-outline" disabled={busy} onPress={() => run(() =>
        pdf(t('report') + ' · ' + date, [...rows.map(([label, value]) => [label, money(value)]), [summary]], dir))}>{t('pdf')}</LedgerAction>
      <LedgerAction icon="grid-outline" disabled={busy} onPress={() => run(() => excel([[month], ...rows], month))}>{t('excel')}</LedgerAction>
    </LedgerSection>
  </>;
}
const layout = StyleSheet.create({
  safe: { flex: 1, backgroundColor: palette.canvas },
  shell: { flex: 1, width: '100%', maxWidth: 670, alignSelf: 'center' },
  header: { paddingHorizontal: 18, paddingVertical: 10 },
  brand: { fontSize: 26, fontWeight: '800', color: palette.deep },
  shopMark: { width: 54, height: 54, borderRadius: 21, alignItems: 'center', justifyContent: 'center', backgroundColor: palette.deep },
  scrollArea: { flex: 1 },
  scroll: { paddingHorizontal: 18, paddingTop: 6, paddingBottom: 20, gap: 12 },
  pending: { marginHorizontal: 18, padding: 8, gap: 6, borderRadius: 13, marginBottom: 6 },
  toast: { marginHorizontal: 12, marginBottom: 6 },
  reminderBanner: { position: 'absolute', top: 8, left: 12, right: 12, elevation: 6, zIndex: 6 },
  formBanner: { backgroundColor: palette.deep, borderRadius: 23, padding: 17, minHeight: 80, overflow: 'hidden' },
  ledgerAmount: { fontSize: 17, fontWeight: '800', fontVariant: ['tabular-nums'] },
  runningBalance: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: palette.line, paddingTop: 10 },
  period: { backgroundColor: palette.accentSoft, borderRadius: 22, padding: 7, gap: 5 },
  periodLabel: { flex: 1, fontSize: 19, fontWeight: '800', textAlign: 'center' },
  chartTrack: { height: 9, backgroundColor: palette.canvas, borderRadius: 6, overflow: 'hidden' },
  chartFill: { height: 9, borderRadius: 6 },
  onboarding: { minHeight: 235, borderRadius: 26, padding: 20, gap: 18, backgroundColor: palette.deep, overflow: 'hidden' },
  onboardingFigure: { width: 112, height: 112, borderRadius: 25, justifyContent: 'center', alignItems: 'center', backgroundColor: palette.darkInset },
  onboardingBadge: { position: 'absolute', right: -9, bottom: -3, borderRadius: 18, padding: 6, backgroundColor: palette.white }
});
