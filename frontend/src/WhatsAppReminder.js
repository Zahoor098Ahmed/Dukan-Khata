import React, { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { LedgerAction } from './LedgerPanels';
import { normalizePhone } from './math';

export default function WhatsAppReminder({ person, online, busy, run, confirm }) {
  const { t, i18n } = useTranslation();
  const [setting, setSetting] = useState(null);
  const latestOnline = useRef(online);
  const path = '/whatsapp/reminders/' + person.clientId;
  const phone = normalizePhone(person.phone || '');

  useEffect(() => { latestOnline.current = online; }, [online]);
  useEffect(() => {
    let current = true;
    setSetting(null);
    if (/^923\d{9}$/.test(phone)) {
      latestOnline.current(path).then(result => {
        if (current) setSetting(result);
      }).catch(() => {});
    }
    return () => { current = false; };
  }, [path, phone]);

  if (!setting?.available) return null;
  const schedule = new Date(Date.UTC(2026, 0, 4 + setting.weekday, setting.hour - 5));
  const locale = ['ur', 'sd', 'pa', 'ps', 'en'].includes(i18n.language) ? i18n.language : 'en-PK';
  const when = new Intl.DateTimeFormat(locale, {
    weekday: 'long', hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Karachi'
  }).format(schedule);
  const save = async enabled => {
    await online(path, { enabled, phone });
    setSetting(current => current && { ...current, enabled });
  };
  return <LedgerAction icon="calendar-outline" disabled={busy} checked={setting.enabled} detail={when}
    onPress={() => setting.enabled ? run(() => save(false)) :
      confirm('whatsappWeeklyConsent', () => save(true), { message: t('whatsappWeeklyConsentMessage') })}>
    {t('whatsappWeeklyReminder')}
  </LedgerAction>;
}
