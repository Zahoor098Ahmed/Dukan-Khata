import { AppState, Platform } from 'react-native';
import * as Notifications from 'expo-notifications';
import { money } from './math';
import { palette } from './ui';

const dailyId = 'dukaan-daily';
const weeklyId = 'dukaan-weekly';
const dailySlots = 7;
let dailyUpdate = Promise.resolve();
let weeklyUpdate = Promise.resolve();
let weeklyState;
const bannerListeners = new Set();
function destination(content) {
  const screen = content?.data?.ledgerDestination;
  return ['report', 'customers'].includes(screen) ? screen : null;
}
Notifications.setNotificationHandler({
  handleNotification: async ({ request }) => {
    const { content } = request;
    const screen = destination(content);
    const showInApp = Boolean(screen && bannerListeners.size && AppState.currentState === 'active');
    if (showInApp) {
      for (const listener of bannerListeners) {
        listener({ destination: screen, title: content.title, message: content.body });
      }
    }
    return { shouldShowBanner: !showInApp, shouldShowList: true, shouldPlaySound: false, shouldSetBadge: false };
  }
});

export function watchReminderBanners(listener) {
  bannerListeners.add(listener);
  return () => bannerListeners.delete(listener);
}

export async function permission() {
  if (Platform.OS === 'web') return false;
  if (Platform.OS === 'android') {
    await Notifications.setNotificationChannelAsync('ledger', {
      name: 'Dukaan Khata', importance: Notifications.AndroidImportance.DEFAULT, lightColor: palette.accent
    });
  }
  const status = await Notifications.getPermissionsAsync();
  if (status.granted) return true;
  return (await Notifications.requestPermissionsAsync()).granted;
}
export function scheduleDaily(enabled, transactions, t) {
  if (Platform.OS === 'web') return Promise.resolve();
  const update = dailyUpdate.then(async () => {
    const now = new Date();
    const first = new Date(now);
    first.setHours(19, 0, 0, 0);
    if (first <= now) first.setDate(first.getDate() + 1);
    for (let index = 0; index < dailySlots; index++) {
      const identifier = dailyId + '-' + index;
      await Notifications.cancelScheduledNotificationAsync(identifier);
      if (!enabled) continue;
      const evening = new Date(first);
      evening.setDate(evening.getDate() + index);
      let credit = 0, received = 0;
      for (const entry of transactions) {
        if (new Date(entry.date).toDateString() !== evening.toDateString()) continue;
        if (entry.type === 'credit_given') credit += entry.amount;
        if (entry.type === 'payment_received') received += entry.amount;
      }
      await Notifications.scheduleNotificationAsync({ identifier,
        content: {
          title: t('daily'), body: t('dailyText', { credit: money(credit), received: money(received) }), color: palette.accent,
          data: { ledgerDestination: 'report' }
        },
        trigger: { type: Notifications.SchedulableTriggerInputTypes.DATE, date: evening, channelId: 'ledger' }
      });
    }
  });
  dailyUpdate = update.catch(() => {});
  return update;
}
export function scheduleWeekly(enabled, t) {
  if (Platform.OS === 'web') return Promise.resolve();
  const content = enabled ? {
    title: t('weekly'), body: t('weeklyText'), color: palette.accent, data: { ledgerDestination: 'customers' }
  } : null;
  const key = JSON.stringify(content);
  const update = weeklyUpdate.then(async () => {
    if (weeklyState === key) return;
    await Notifications.cancelScheduledNotificationAsync(weeklyId);
    if (content) await Notifications.scheduleNotificationAsync({ identifier: weeklyId, content,
      trigger: { type: Notifications.SchedulableTriggerInputTypes.WEEKLY, weekday: 6, hour: 18, minute: 0, channelId: 'ledger' }
    });
    weeklyState = key;
  });
  weeklyUpdate = update.catch(() => {});
  return update;
}

export function watchReminders(open) {
  if (Platform.OS === 'web') return () => {};
  function handle(response) {
    const target = destination(response?.notification.request.content);
    if (!target) return;
    try { Notifications.clearLastNotificationResponse(); } catch {}
    open(target);
  }
  try {
    handle(Notifications.getLastNotificationResponse());
    const subscription = Notifications.addNotificationResponseReceivedListener(handle);
    return () => subscription.remove();
  } catch {
    return () => {};
  }
}
