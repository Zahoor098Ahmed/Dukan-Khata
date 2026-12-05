import React, { useEffect, useRef, useState } from 'react';
import { Share, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { Button, Copy, Field, styles } from './ui';
import { LedgerAction, LedgerSection, LedgerTotal, Journal } from './LedgerPanels';
import { localReport, monthKey } from './math';
import { entryNote } from './Entry';

function useOnlineScreen(path, online) {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [revision, setRevision] = useState(0);
  const latest = useRef(online);
  useEffect(() => { latest.current = online; }, [online]);
  useEffect(() => {
    let current = true;
    latest.current(path).then(value => {
      if (current) { setData(value); setError(''); }
    }).catch(failure => { if (current) { setData(null); setError(failure.message); } });
    return () => { current = false; };
  }, [path, revision]);
  return { data, error, reload: () => setRevision(value => value + 1) };
}

export function StaffAccessScreen({ online, run, busy, confirm, openShop }) {
  const { t } = useTranslation();
  const { data, error, reload } = useOnlineScreen('/staff/access', online);
  const [label, setLabel] = useState('');
  const [code, setCode] = useState('');
  const [invite, setInvite] = useState('');
  if (error) return <><Copy>{t('network')}</Copy><Button onPress={reload}>{t('retry')}</Button></>;
  if (!data) return <Copy>{t('activityLoading')}</Copy>;
  return <>
    <Copy style={styles.muted}>{t('staffRules')}</Copy>
    <View style={styles.panel}>
      <Field label={t('staffName')} value={label} onChangeText={setLabel} maxLength={60} />
      <Button disabled={busy || !label.trim()} onPress={() => run(async () => {
        const result = await online('/staff/invite', { label });
        setLabel('');
        setInvite(result.code);
        reload();
      })}>{t('staffInvite')}</Button>
      {!!invite && <>
        <Copy selectable>{invite}</Copy>
        <Button icon="share-outline" onPress={() => run(() => Share.share({ message: invite }))}>{t('staffShareCode')}</Button>
      </>}
    </View>
    {!!data.members.length && <LedgerSection title={t('staffMembers')}>
      {data.members.map((member, index) => <LedgerAction key={member.id} first={index === 0}
        icon="person-remove-outline" detail={t(member.joined ? 'staffRevoke' : 'staffPending')}
        disabled={busy} onPress={() => confirm('staffRevoke', async () => {
          await online('/staff/revoke', { id: member.id });
          setInvite('');
          reload();
        })}>{member.label}</LedgerAction>)}
    </LedgerSection>}
    <View style={styles.panel}>
      <Field label={t('staffCode')} value={code} onChangeText={setCode} autoCapitalize="none" autoCorrect={false} maxLength={40} />
      <Button disabled={busy || !code.trim()} onPress={() => run(async () => {
        await online('/staff/accept', { code });
        setCode('');
        reload();
      })}>{t('staffJoin')}</Button>
    </View>
    {!!data.shops.length && <LedgerSection title={t('staffShops')}>
      {data.shops.map((shop, index) => <LedgerAction key={shop.id} first={index === 0} icon="storefront-outline"
        onPress={() => openShop(shop)}>{shop.phone}</LedgerAction>)}
    </LedgerSection>}
  </>;
}

const entryTypes = ['credit_given', 'payment_received', 'stock_credit', 'payment_made', 'sale', 'expense', 'cash_stock'];

export function StaffShopScreen({ shop, online, addEntry }) {
  const { t } = useTranslation();
  const { data, error, reload } = useOnlineScreen('/staff/shops/' + shop.id + '/ledger', online);
  if (error) return <><Copy>{t(error === 'staffAccessUnavailable' ? error : 'network')}</Copy>
    <Button onPress={reload}>{t('retry')}</Button></>;
  if (!data) return <Copy>{t('activityLoading')}</Copy>;
  const summary = localReport(data.transactions, monthKey());
  return <>
    <LedgerTotal label={t('receivable')} value={summary.receivable} />
    <LedgerTotal label={t('payable')} value={summary.payable} />
    <LedgerSection title={t('add')}>
      {entryTypes.map((type, index) => <LedgerAction first={index === 0} key={type} icon="add-outline"
        onPress={() => addEntry(type, data)}>{t(type)}</LedgerAction>)}
    </LedgerSection>
    <LedgerSection title={t('history')}>
      <Journal rows={[...data.transactions].sort((a, b) => b.date.localeCompare(a.date))}
        t={t} formatNote={entryNote} />
    </LedgerSection>
  </>;
}
