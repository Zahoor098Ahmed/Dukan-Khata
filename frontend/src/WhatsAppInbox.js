import React, { useEffect, useRef, useState } from 'react';
import { View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { Button, Copy, palette, styles } from './ui';
import { normalizePhone } from './math';

export default function WhatsAppInbox({ load, contacts }) {
  const { t } = useTranslation();
  const [result, setResult] = useState(null);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(true);
  const refresh = useRef(null);
  const latestLoad = useRef(load);
  useEffect(() => { latestLoad.current = load; }, [load]);
  useEffect(() => {
    let active = true;
    let pending = false;
    const fetchInbox = async (manual = false) => {
      if (!active || pending) return;
      pending = true;
      if (manual) setBusy(true);
      try {
        const next = await latestLoad.current();
        if (active) { setResult(next); setFailed(false); }
      } catch {
        if (active) setFailed(true);
      } finally {
        pending = false;
        if (active) setBusy(false);
      }
    };
    refresh.current = fetchInbox;
    fetchInbox();
    const timer = setInterval(fetchInbox, 15000);
    return () => { active = false; clearInterval(timer); };
  }, []);
  const names = new Map(contacts.filter(person => person.phone)
    .map(person => [normalizePhone(person.phone), person.name]));
  return <>
    <Button icon="refresh-outline" disabled={busy} onPress={() => refresh.current?.(true)}>
      {t(busy ? 'whatsappLoading' : 'whatsappRefresh')}
    </Button>
    {failed && <Copy style={{ color: palette.red }}>{t('whatsappInboxError')}</Copy>}
    {result && !result.connected && <Copy style={styles.muted}>{t('whatsappNotConnected')}</Copy>}
    {result?.connected && !result.messages.length && <Copy style={styles.muted}>{t('whatsappInboxEmpty')}</Copy>}
    {result?.messages.map(message => <View key={message._id} style={styles.panel}>
      <Copy style={styles.section}>{names.get(message.peer) || '+' + message.peer}</Copy>
      <Copy>{message.body}</Copy>
      <Copy style={styles.muted}>{t(message.outgoing ? 'whatsappSent' : 'whatsappReceived')} · {
        new Intl.DateTimeFormat('en-PK', { dateStyle: 'medium', timeStyle: 'short',
          timeZone: 'Asia/Karachi' }).format(new Date(message.date))
      }</Copy>
    </View>)}
  </>;
}
