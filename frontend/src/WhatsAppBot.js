import React, { useEffect, useRef, useState } from 'react';
import { AppState, Linking } from 'react-native';
import { useTranslation } from 'react-i18next';
import { Button, Copy, styles } from './ui';

export default function WhatsAppBot({ online, busy, run, confirm }) {
  const { t } = useTranslation();
  const [status, setStatus] = useState(null);
  const [failed, setFailed] = useState(false);
  const [revision, setRevision] = useState(0);
  const latestOnline = useRef(online);

  useEffect(() => { latestOnline.current = online; }, [online]);
  useEffect(() => {
    let active = true;
    let generation = 0;
    const refresh = async () => {
      const attempt = ++generation;
      try {
        const value = await latestOnline.current('/whatsapp/bot');
        if (active && attempt === generation) { setStatus(value); setFailed(false); }
      } catch {
        if (active && attempt === generation) { setStatus(null); setFailed(true); }
      }
    };
    refresh();
    const listener = AppState.addEventListener('change', state => { if (state === 'active') refresh(); });
    return () => { active = false; listener.remove(); };
  }, [revision]);

  if (failed) return <><Copy>{t('network')}</Copy>
    <Button onPress={() => setRevision(value => value + 1)}>{t('retry')}</Button></>;
  if (!status) return <Copy>{t('activityLoading')}</Copy>;
  if (!status.configured) return <Copy>{t('whatsappBotUnavailable')}</Copy>;
  if (!status.verified) return <Copy>{t('whatsappBotVerify')}</Copy>;
  if (!status.linked) return <>
    <Copy style={styles.muted}>{t('whatsappBotInstructions')}</Copy>
    <Button icon="logo-whatsapp" kind="solid" disabled={busy} onPress={() => run(async () => {
      const { url } = await online('/whatsapp/bot/link', {});
      await Linking.openURL(url);
    })}>{t('whatsappBotLink')}</Button>
    <Button onPress={() => setRevision(value => value + 1)}>{t('whatsappRefresh')}</Button>
  </>;
  return <>
    <Copy style={styles.muted}>{t('whatsappBotReady')}</Copy>
    <Button icon="logo-whatsapp" kind="solid" disabled={busy} onPress={() => run(() =>
      Linking.openURL('https://wa.me/' + status.number + '?text=HELP'))}>{t('whatsappBotOpen')}</Button>
    <Button icon="unlink-outline" disabled={busy} onPress={() => confirm('whatsappBotUnlink', async () => {
      await online('/whatsapp/bot/unlink', {});
      setRevision(value => value + 1);
    })}>{t('whatsappBotUnlink')}</Button>
  </>;
}
