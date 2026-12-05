import React, { useContext, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { Button, Copy, Direction, LedgerBackdrop, Row, amountColor, palette, signs, styles } from './ui';
import { money } from './math';

const ledgerDate = new Intl.DateTimeFormat('en-PK', {
  day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Karachi'
});
const dateText = date => ledgerDate.format(new Date(date));

export function IconTile({ icon, tone = 'green' }) {
  const backgroundColor = tone === 'red' ? palette.blush : tone === 'gold' ? palette.warm :
    tone === 'accent' ? palette.accent : palette.mint;
  return <View style={[panel.icon, { backgroundColor }]}>
    <Ionicons name={icon} size={22} color={tone === 'red' ? palette.red : palette.deep} />
  </View>;
}

export function LedgerSection({ title, children }) {
  return <View style={panel.section}>
    {title && <Copy style={panel.heading}>{title}</Copy>}
    <View style={panel.surface}>{children}</View>
  </View>;
}

export function LedgerAction({ children, icon, tone, onPress, checked, selected, expanded, disabled, detail, trailing, first }) {
  const rtl = useContext(Direction);
  const toggle = checked !== undefined;
  const isDisabled = Boolean(disabled);
  const endIcon = expanded !== undefined ? (expanded ? 'chevron-up' : 'chevron-down')
    : selected ? 'checkmark-circle' : rtl ? 'chevron-back' : 'chevron-forward';
  return <Pressable onPress={onPress} disabled={isDisabled} accessibilityRole={toggle ? 'switch' : 'button'}
    accessibilityState={{ checked, selected, expanded, disabled: isDisabled }}
    style={({ pressed }) => [panel.action, !first && panel.rule, (pressed || isDisabled) && panel.faded]}>
    <Row>
      <IconTile icon={icon} tone={tone} />
      <View style={{ flex: 1, minWidth: 0 }}>
        <Copy style={[panel.actionText, tone === 'red' && !trailing && { color: palette.red }]}>{children}</Copy>
        {detail && <Copy style={styles.muted}>{detail}</Copy>}
      </View>
      {trailing && <Copy style={[panel.amount, panel.trailing, { color: tone === 'red' ? palette.red : palette.green }]}>{trailing}</Copy>}
      {toggle ? <View style={[panel.switchTrack, checked && panel.switchOn]}>
        <View style={[panel.switchThumb, checked && panel.switchThumbOn, checked !== rtl && panel.switchEnd]} />
      </View> : <Ionicons name={endIcon}
        size={20} color={selected ? palette.green : palette.muted} />}
    </Row>
  </Pressable>;
}

export function LedgerDisclosure({ title, icon, children }) {
  const [expanded, setExpanded] = useState(false);
  return <>
    <LedgerAction icon={icon} expanded={expanded} onPress={() => setExpanded(value => !value)}>{title}</LedgerAction>
    {expanded && children}
  </>;
}

export function LedgerTotal({ label, value, caption, detail, icon, negative = false }) {
  return <View style={panel.total}>
    <LedgerBackdrop />
    <Row style={{ alignItems: 'flex-start' }}>
      <IconTile icon={icon} tone={negative ? 'red' : 'accent'} />
      <View style={{ flex: 1, minWidth: 0 }}>
        <Copy style={panel.totalLabel}>{label}</Copy>
        {caption && <Copy style={panel.totalCaption}>{caption}</Copy>}
      </View>
    </Row>
    <Copy numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.55}
      style={[styles.number, panel.totalValue, { color: negative ? palette.lossOnDark : palette.accent }]}>{money(value)}</Copy>
    {detail && <Copy style={panel.totalCaption}>{detail}</Copy>}
  </View>;
}

export function LedgerEmpty({ icon = 'book-outline', children }) {
  return <Row style={panel.empty}>
    <IconTile icon={icon} tone="gold" />
    <Copy style={[styles.muted, { flex: 1 }]}>{children}</Copy>
  </Row>;
}

export function Journal({ rows, t, onEdit, onDelete, formatNote }) {
  const [expanded, setExpanded] = useState(null);
  const [page, setPage] = useState(0);
  if (!rows.length) return <LedgerEmpty>{t('empty')}</LedgerEmpty>;
  const pageSize = 30;
  const lastPage = Math.ceil(rows.length / pageSize) - 1;
  const currentPage = Math.min(page, lastPage);
  const visibleRows = rows.slice(currentPage * pageSize, (currentPage + 1) * pageSize);
  return <>{visibleRows.map((row, index) => {
    const day = dateText(row.date);
    const firstOfDay = index === 0 || dateText(visibleRows[index - 1].date) !== day;
    const open = row.clientId === expanded;
    return <View key={row.clientId}>
      {firstOfDay && <Copy style={[panel.journalDate, index > 0 && panel.rule]}>{day}</Copy>}
      <Pressable accessibilityRole="button" accessibilityState={{ expanded: open }}
        style={({ pressed }) => [panel.journalRow, panel.rule, pressed && panel.faded]}
        onPress={() => setExpanded(open ? null : row.clientId)}>
        <Row>
          <IconTile icon={signs[row.type]} tone={amountColor(row.type) === palette.red ? 'red' : 'green'} />
          <View style={{ flex: 1, minWidth: 0 }}>
            <Copy style={panel.actionText}>{t(row.type)}</Copy>
            {!!row.note && <Copy numberOfLines={open ? undefined : 2} style={styles.muted}>{formatNote(row.note, t)}</Copy>}
          </View>
          <View style={panel.journalValue}>
            <Copy style={[panel.amount, { color: amountColor(row.type) }]}>{money(row.amount)}</Copy>
            {row.balance !== undefined && <Copy style={panel.running}>{t('balance')} · {money(row.balance)}</Copy>}
          </View>
          <Ionicons name={open ? 'chevron-up' : 'chevron-down'} size={16} color={palette.muted} />
        </Row>
      </Pressable>
      {open && (onEdit || onDelete) && <Row style={panel.journalActions}>
        {onEdit && <Button style={{ flex: 1 }} icon="create-outline" onPress={() => onEdit(row)}>{t('edit')}</Button>}
        {onDelete && <Button style={{ flex: 1 }} icon="trash-outline" kind="danger" onPress={() => onDelete(row)}>{t('delete')}</Button>}
      </Row>}
    </View>;
  })}
    {lastPage > 0 && <Row style={panel.journalActions}>
      <Button style={{ flex: 1 }} disabled={currentPage === 0}
        onPress={() => { setExpanded(null); setPage(currentPage - 1); }}>{t('previous')}</Button>
      <Copy accessibilityLiveRegion="polite">{currentPage + 1} / {lastPage + 1}</Copy>
      <Button style={{ flex: 1 }} disabled={currentPage === lastPage}
        onPress={() => { setExpanded(null); setPage(currentPage + 1); }}>{t('next')}</Button>
    </Row>}
  </>;
}

const panel = StyleSheet.create({
  section: { gap: 8 },
  heading: { fontSize: 19, fontWeight: '800' },
  surface: { backgroundColor: palette.white, borderColor: palette.line, borderWidth: 1, borderRadius: 20, overflow: 'hidden' },
  icon: { width: 42, height: 42, borderRadius: 21, alignItems: 'center', justifyContent: 'center' },
  action: { minHeight: 62, justifyContent: 'center', paddingHorizontal: 13, paddingVertical: 10 },
  actionText: { fontSize: 16, fontWeight: '800' },
  rule: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: palette.line },
  switchTrack: { width: 43, height: 25, borderRadius: 13, padding: 3, backgroundColor: palette.line },
  switchOn: { backgroundColor: palette.accent },
  switchThumb: { height: 19, width: 19, borderRadius: 10, backgroundColor: palette.white },
  switchThumbOn: { backgroundColor: palette.deep },
  switchEnd: { alignSelf: 'flex-end' },
  faded: { opacity: 0.6 },
  total: { gap: 10, backgroundColor: palette.deep, padding: 17, borderRadius: 25, overflow: 'hidden' },
  totalLabel: { fontSize: 19, color: palette.white, fontWeight: '800' },
  totalCaption: { color: palette.onDark, fontSize: 14 },
  totalValue: { fontSize: 39 },
  empty: { minHeight: 75, padding: 13 },
  journalDate: { backgroundColor: palette.canvas, paddingVertical: 6, paddingHorizontal: 13, color: palette.muted, fontSize: 13, fontWeight: '700' },
  journalRow: { minHeight: 67, justifyContent: 'center', paddingHorizontal: 11, paddingVertical: 10 },
  journalValue: { flexShrink: 1, gap: 3, maxWidth: '40%' },
  amount: { fontSize: 16, fontWeight: '800', fontVariant: ['tabular-nums'] },
  trailing: { flexShrink: 1, maxWidth: '42%' },
  running: { fontSize: 12, color: palette.muted },
  journalActions: { backgroundColor: palette.canvas, padding: 10, gap: 8 }
});
