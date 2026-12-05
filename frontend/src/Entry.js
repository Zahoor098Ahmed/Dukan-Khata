import React, { useEffect, useRef, useState } from 'react';
import { Keyboard, StyleSheet, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useTranslation } from 'react-i18next';
import { requireOptionalNativeModule } from 'expo';
import { Button, Copy, Field, LedgerBackdrop, Row, amountColor, palette, signs, styles } from './ui';
import { digits, money, partyType } from './math';
import { languages } from './i18n';
import { parseVoice } from './voice';
import { IconTile, LedgerAction, LedgerSection } from './LedgerPanels';

const recognition = requireOptionalNativeModule('ExpoSpeechRecognition');
function useSpeechEvent(event, listener) {
  const latest = useRef(listener);
  useEffect(() => { latest.current = listener; }, [listener]);
  useEffect(() => {
    const subscription = recognition?.addListener(event, value => latest.current(value));
    return () => subscription?.remove();
  }, [event]);
}

const categories = [['rent', 'home-outline'], ['electricity', 'flash-outline'],
  ['salary', 'people-outline'], ['other', 'ellipsis-horizontal-outline']];
const expenseNotes = {
  rent: 'rent', electricity: 'electricity', salary: 'salary', other: 'other'
};
export function entryNote(note, t) {
  const match = note?.match(/^(rent|electricity|salary|other):(?: (.*))?$/);
  return match ? t(match[1]) + (match[2] ? ' · ' + match[2] : '') : note;
}

export default function Entry({ route, ledger, onCommit, onPerson, busy }) {
  const { t, i18n } = useTranslation();
  const original = route.original;
  const type = route.type;
  const group = partyType(type);
  const [party, setParty] = useState(route.party || original?.party);
  const [query, setQuery] = useState('');
  const [amount, setAmount] = useState(String(original?.amount || route.amount || ''));
  const savedCategory = original?.note?.match(/^(rent|electricity|salary|other):(?: (.*))?$/);
  const [note, setNote] = useState(savedCategory ? savedCategory[2] || '' : original?.note || route.note || '');
  const [category, setCategory] = useState(savedCategory?.[1] || 'other');
  const [showNote, setShowNote] = useState(Boolean(original?.note || route.note));
  const [review, setReview] = useState(false);
  const [listening, setListening] = useState(false);
  const [voiceError, setVoiceError] = useState(false);
  const [showDictation, setShowDictation] = useState(false);
  const [transcript, setTranscript] = useState('');
  const starting = useRef(false);
  const active = useRef(true);

  const people = group ? ledger[group] : [];
  const selected = people.find(person => person.clientId === party);
  const recent = new Map();
  for (const entry of ledger.transactions) {
    if (partyType(entry.type) !== group) continue;
    const date = Date.parse(entry.date);
    recent.set(entry.party, Math.max(recent.get(entry.party) || 0, date));
  }
  const matches = [...people].sort((a, b) => (recent.get(b.clientId) || 0) - (recent.get(a.clientId) || 0) ||
    a.name.localeCompare(b.name)).filter(person => query.trim().length < 2 ||
    person.name.toLowerCase().includes(query.trim().toLowerCase())).slice(0, query.trim().length < 2 ? 4 : 12);
  const amountValue = Number(amount);
  const canReview = amountValue > 0 && (!group || selected);
  const partyIcon = group === 'suppliers' ? 'cube-outline' : 'person-outline';
  const payload = {
    type, party: selected?.clientId || null, amount: amountValue,
    note: type === 'expense' ? expenseNotes[category] + ':' + (note.trim() ? ' ' + note.trim() : '') : note.trim(),
    date: original?.date || new Date().toISOString()
  };

  function applyTranscript(value) {
    const parsed = parseVoice(value, people.map(person => person.name));
    if (!parsed.amount || parsed.amount > 999999999) {
      setVoiceError(true);
      return;
    }
    const matchingPeople = people.filter(person => person.name === parsed.name);
    const nextParty = !parsed.name || original ? selected :
      matchingPeople.length === 1 ? matchingPeople[0] : undefined;

    Keyboard.dismiss();
    setShowDictation(false);
    setTranscript('');
    setVoiceError(false);
    setAmount(String(parsed.amount));
    setParty(nextParty?.clientId);
    setQuery(nextParty ? '' : parsed.name);
    setReview(!group || Boolean(nextParty));
  }

  function openDictation() {
    setVoiceError(false);
    setShowDictation(true);
  }
  useSpeechEvent('result', event => {
    if (event.isFinal) applyTranscript(event.results[0]?.transcript || '');
  });
  useSpeechEvent('end', () => setListening(false));
  useSpeechEvent('error', event => {
    setListening(false);
    if (event.error !== 'aborted') openDictation();
  });
  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
      try { recognition?.abort(); } catch {}
    };
  }, []);

  async function speak() {
    if (starting.current) return;
    setVoiceError(false);
    starting.current = true;
    try {
      if (listening) return recognition.stop();
      if (!recognition?.isRecognitionAvailable()) return openDictation();
      const permission = await recognition.requestPermissionsAsync();
      if (!active.current) return;
      if (!permission.granted) return openDictation();
      const lang = languages.find(([id]) => id === i18n.language)?.[2] || 'ur-PK';
      const supported = await recognition.getSupportedLocales({}).catch(() => ({ locales: [] }));
      if (!active.current) return;
      const locales = supported.locales.map(locale => locale.replace(/_/g, '-'));
      const alternatives = lang === 'en-PK' ? ['en-US', 'en-GB'] : ['ur-PK', 'en-PK', 'en-US'];
      const language = locales.length
        ? [lang, ...alternatives].find(locale => locales.includes(locale))
        : lang;
      if (!language) return openDictation();
      Keyboard.dismiss();
      setShowDictation(false);
      setListening(true);
      recognition.start({
        lang: language,
        contextualStrings: people.slice(0, 25).map(person => person.name),
        interimResults: false, continuous: false
      });
    } catch {
      if (active.current) {
        setListening(false);
        openDictation();
      }
    } finally {
      starting.current = false;
    }
  }
  if (review) return <>
    <View style={[styles.panel, layout.receipt]}>
      <Row>
        <View style={layout.receiptIcon}><Ionicons name="receipt-outline" size={24} color={palette.deep} /></View>
        <View style={{ flex: 1 }}>
          <Copy style={styles.section}>{t('review')}</Copy>
          <Copy style={styles.muted}>{t(type)}{selected ? ' · ' + selected.name : ''}</Copy>
        </View>
      </Row>
      <View style={layout.receiptTotal}>
        <Copy style={layout.onDark}>{t('amount')}</Copy>
        <Copy numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.55}
          style={[styles.number, { fontSize: 38, color: amountColor(type) === palette.red ? palette.lossOnDark : palette.accent }]}>
          {money(amountValue)}
        </Copy>
      </View>
      {!!payload.note && <Copy>{entryNote(payload.note, t)}</Copy>}
    </View>
    <Button icon="checkmark-circle-outline" kind="solid" disabled={busy} onPress={() => onCommit(payload)}>{t('confirm')}</Button>
    <Button icon="create-outline" onPress={() => setReview(false)}>{t('edit')}</Button>
  </>;
  const partyPicker = group && (selected ? <Row style={styles.panel}>
      <IconTile icon={partyIcon} tone="accent" />
      <View style={{ flex: 1, minWidth: 0 }}>
        <Copy style={styles.muted}>{t(group)}</Copy>
        <Copy style={styles.section}>{selected.name}</Copy>
      </View>
      {!original && <Button label={t('edit')} icon="create-outline" style={{ width: 56 }} onPress={() => setParty(null)} />}
    </Row> : <>
      <Field label={t('find')} icon="search-outline" value={query}
        onChangeText={setQuery} maxLength={80} />
      <LedgerSection>
        {matches.map((person, index) => <LedgerAction key={person.clientId}
          first={index === 0} icon={partyIcon} onPress={() => setParty(person.clientId)}>{person.name}</LedgerAction>)}
        {onPerson && <LedgerAction first={!matches.length} icon="person-add-outline" tone="gold"
          onPress={() => onPerson(group, { type, amount, note }, query)}>{t('add')}</LedgerAction>}
        {!onPerson && !matches.length && <Copy style={styles.panel}>{t('empty')}</Copy>}
      </LedgerSection>
    </>);
  return <>
    {type === 'expense' && <View style={layout.shortcuts}>
      {categories.map(([key, icon]) => <Button key={key} style={layout.category} kind={category === key ? 'solid' : 'plain'}
        icon={icon} onPress={() => setCategory(key)}>{t(key)}</Button>)}
    </View>}
    <View style={[styles.panel, layout.amountPanel]}>
      <LedgerBackdrop />
      <Field label={t('amount')} placeholder="0" value={amount} inputMode="numeric" keyboardType="number-pad"
        maxLength={12} inputStyle={layout.amountInput} labelStyle={layout.onDark}
        onChangeText={value => setAmount(digits(value).replace(/\D/g, '').slice(0, 9))} />
      <View style={layout.shortcuts}>{[100, 200, 500, 1000].map(value =>
        <Button key={value} kind="inset" style={layout.preset} onPress={() => setAmount(String(value))}>{String(value)}</Button>)}</View>
    </View>
    {partyPicker}
    <Button icon={signs[type]} kind="solid" disabled={!canReview || listening || showDictation}
      onPress={() => { Keyboard.dismiss(); setReview(true); }}>{t('review')}</Button>
    <Row>
      <Button icon={listening ? 'stop-circle-outline' : showDictation ? 'close-outline' : 'mic-outline'}
        onPress={showDictation ? () => { Keyboard.dismiss(); setShowDictation(false); setVoiceError(false); } : speak}
        style={{ flex: 1 }}>
        {t(listening ? 'voiceStop' : showDictation ? 'cancel' : 'voice')}
      </Button>
      {!showNote && <Button icon="document-text-outline" onPress={() => setShowNote(true)} style={{ flex: 1 }}>{t('note')}</Button>}
    </Row>
    {listening && <Copy style={styles.muted}>{t('voiceHint')}</Copy>}
    {showDictation && <View style={[styles.panel, layout.receipt]}>
      <Copy style={styles.muted}>{t('dictationHint')}</Copy>
      <Field autoFocus label={t('voice')} icon="mic-outline" placeholder={group ? 'Ali 500' : '500'}
        value={transcript} onChangeText={value => { setTranscript(value); setVoiceError(false); }}
        maxLength={120} returnKeyType="done" onSubmitEditing={() => applyTranscript(transcript)} />
      <Button kind="solid" icon="arrow-forward-outline" disabled={!transcript.trim()}
        onPress={() => applyTranscript(transcript)}>{t('useVoiceEntry')}</Button>
    </View>}
    {voiceError && <Copy accessibilityLiveRegion="polite" style={{ color: palette.red }}>{t('voiceAmountError')}</Copy>}
    {showNote && <Field label={t('note')} value={note} onChangeText={setNote} maxLength={180} />}
  </>;
}
const layout = StyleSheet.create({
  shortcuts: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, justifyContent: 'space-between' },
  category: { width: '49%' },
  amountPanel: { backgroundColor: palette.deep, borderColor: palette.deep, gap: 9, padding: 13, overflow: 'hidden' },
  onDark: { color: palette.onDark, fontWeight: '700' },
  amountInput: { minHeight: 65, backgroundColor: palette.accentSoft, fontSize: 34, fontWeight: '800', fontVariant: ['tabular-nums'], writingDirection: 'ltr' },
  preset: { flex: 1, paddingHorizontal: 4 },
  receipt: { gap: 14 },
  receiptIcon: { width: 44, height: 44, borderRadius: 22, backgroundColor: palette.accent, justifyContent: 'center', alignItems: 'center' },
  receiptTotal: { padding: 13, gap: 3, borderRadius: 17, backgroundColor: palette.deep }
});
