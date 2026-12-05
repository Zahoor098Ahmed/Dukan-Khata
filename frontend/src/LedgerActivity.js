import React, { useEffect, useRef, useState } from 'react';
import { View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { Button, Copy, styles } from './ui';
import { money } from './math';

const dateTime = new Intl.DateTimeFormat('en-PK', {
  dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Karachi'
});
const actions = { create: 'add', edit: 'edit', update: 'edit', delete: 'delete', restore: 'restore' };

export default function LedgerActivity({ load }) {
  const { t } = useTranslation();
  const [entries, setEntries] = useState(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const latestLoad = useRef(load);
  useEffect(() => { latestLoad.current = load; }, [load]);
  useEffect(() => {
    let active = true;
    latestLoad.current().then(({ entries }) => {
      if (active) setEntries(entries);
    }).catch(() => { if (active) setFailed(true); });
    return () => { active = false; };
  }, [attempt]);
  return <>
    <Copy style={styles.muted}>{t('syncedActivity')}</Copy>
    <Button icon="refresh-outline" disabled={!entries && !failed}
      onPress={() => { setFailed(false); setEntries(null); setAttempt(value => value + 1); }}>
      {t(!entries && !failed ? 'activityLoading' : 'retry')}
    </Button>
    {failed && <Copy accessibilityLiveRegion="polite">{t('network')}</Copy>}
    {entries?.length === 0 && <Copy>{t('empty')}</Copy>}
    {entries?.map(event => <View key={event.id} style={styles.panel}>
      <Copy style={styles.section}>{event.name || t(event.type || (event.collection === 'transactions' ? 'history' : event.collection))}</Copy>
      {event.amount !== undefined && <Copy>{money(event.amount)}</Copy>}
      <Copy style={styles.muted}>{t(actions[event.action])} · {
        event.actorName || t(event.actor === 'owner' ? 'activityOwner' : 'activityStaff')
      }</Copy>
      <Copy style={styles.muted}>{dateTime.format(new Date(event.at))}</Copy>
    </View>)}
  </>;
}
