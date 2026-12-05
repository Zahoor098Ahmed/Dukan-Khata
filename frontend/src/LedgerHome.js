import React, { useContext } from 'react';
import { Pressable, StyleSheet, View, useWindowDimensions } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useTranslation } from 'react-i18next';
import { Copy, Direction, LedgerBackdrop, Row, palette, styles } from './ui';
import { money, monthKey } from './math';
import { languages } from './i18n';

export function monthLabel(month, language) {
  const locale = languages.find(([key]) => key === language)?.[2] || 'en-PK';
  const date = new Date(month + '-01T12:00:00Z');
  return new Intl.DateTimeFormat(language === 'roman-ur' ? 'en-PK' : locale, {
    month: 'long', year: 'numeric', timeZone: 'Asia/Karachi'
  }).format(date);
}

function BalanceCard({ title, value, payable = false, onPress }) {
  const rtl = useContext(Direction);
  const color = payable ? palette.red : palette.green;
  const tint = payable ? palette.blush : palette.accentSoft;
  return <Pressable accessibilityRole="button" accessibilityLabel={title + ', ' + money(value)}
    onPress={onPress} style={({ pressed }) => [home.balance, pressed && home.pressed]}>
    <Row style={home.balanceTop}>
      <View style={[home.balanceIcon, { backgroundColor: tint }]}>
        <Ionicons name={payable ? 'arrow-up-outline' : 'arrow-down-outline'} color={color} size={21} />
      </View>
      <Ionicons name={rtl ? 'chevron-back' : 'chevron-forward'} color={palette.muted} size={17} />
    </Row>
    <Copy style={home.balanceTitle}>{title}</Copy>
    <Copy numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.55}
      style={[styles.number, home.balanceValue, { color }]}>{money(value)}</Copy>
  </Pressable>;
}

export default function LedgerHome({ totals, onCustomers, onSuppliers, onReport, onCredit, onStock, onSale }) {
  const { t, i18n } = useTranslation();
  const rtl = useContext(Direction);
  const { width, fontScale } = useWindowDimensions();
  const stack = width < 345 || fontScale > 1.3;
  const profitColor = totals.profit < 0 ? palette.lossOnDark : palette.accent;
  return <>
    <Pressable accessibilityRole="button"
      accessibilityLabel={t('report') + ', ' + money(totals.profit)}
      onPress={onReport} style={({ pressed }) => [home.report, pressed && home.pressed]}>
      <LedgerBackdrop />
      <Row style={home.reportHeader}>
        <Row style={{ flex: 1, gap: 9 }}>
          <View style={home.reportIcon}><Ionicons name="book-outline" color={palette.accent} size={21} /></View>
          <Copy style={home.reportDate}>{monthLabel(monthKey(), i18n.language)}</Copy>
        </Row>
        <View style={home.reportArrow}>
          <Ionicons name={rtl ? 'arrow-back' : 'arrow-forward'} color={palette.deep} size={21} />
        </View>
      </Row>
      <Copy style={home.reportTitle}>{t('report')}</Copy>
      <Copy adjustsFontSizeToFit minimumFontScale={0.55} numberOfLines={1}
        style={[styles.number, home.reportValue, { color: profitColor }]}>{money(totals.profit)}</Copy>
    </Pressable>

    <Row style={[home.balanceRow, stack && home.stacked]}>
      <BalanceCard title={t('customers')} value={totals.receivable} onPress={onCustomers} />
      <BalanceCard title={t('suppliers')} value={totals.payable} payable onPress={onSuppliers} />
    </Row>

    <View style={home.actions}>
      <Copy style={home.actionsTitle}>{t('quickEntries')}</Copy>
      <Row style={[home.actionRow, stack && home.stacked]}>
        <EntryTile icon="person-add-outline" title={t('credit_given')} onPress={onCredit} tint={palette.mint} />
        <EntryTile icon="cube-outline" title={t('stockEntry')} onPress={onStock} tint={palette.mint} />
        <EntryTile icon="cart-outline" title={t('sale')} onPress={onSale} tint={palette.accent} emphasized />
      </Row>
    </View>
  </>;
}

function EntryTile({ icon, title, onPress, tint, emphasized }) {
  return <Pressable accessibilityRole="button" onPress={onPress}
    style={({ pressed }) => [home.tile, emphasized && home.tileEmphasized, pressed && home.pressed]}>
    <View style={[home.tileIcon, { backgroundColor: tint }]}>
      <Ionicons name={icon} color={palette.deep} size={23} />
      <View style={home.plus}><Ionicons name="add" color={palette.accent} size={13} /></View>
    </View>
    <Copy style={home.tileTitle}>{title}</Copy>
  </Pressable>;
}

const home = StyleSheet.create({
  report: { backgroundColor: palette.deep, borderRadius: 27, padding: 18, gap: 5, overflow: 'hidden' },
  reportHeader: { justifyContent: 'space-between', marginBottom: 10 },
  reportIcon: { width: 40, height: 40, borderRadius: 20, backgroundColor: palette.darkInset, alignItems: 'center', justifyContent: 'center' },
  reportArrow: { width: 43, height: 43, borderRadius: 22, backgroundColor: palette.accent, alignItems: 'center', justifyContent: 'center' },
  reportDate: { flex: 1, color: palette.onDark, fontSize: 14, fontWeight: '700' },
  reportTitle: { color: palette.white, fontSize: 17, fontWeight: '700' },
  reportValue: { fontSize: 44 },
  balanceRow: { alignItems: 'stretch', gap: 10 },
  balance: { flexGrow: 1, flexBasis: 0, minWidth: 0, minHeight: 118, padding: 12, gap: 5, borderWidth: 1,
    borderColor: palette.line, borderRadius: 19, backgroundColor: palette.white },
  balanceTop: { justifyContent: 'space-between' },
  balanceIcon: { width: 35, height: 35, borderRadius: 18, alignItems: 'center', justifyContent: 'center' },
  balanceTitle: { fontSize: 15, fontWeight: '700' },
  balanceValue: { fontSize: 26 },
  actions: { gap: 9 },
  actionsTitle: { fontSize: 19, fontWeight: '800' },
  actionRow: { alignItems: 'stretch', gap: 8 },
  tile: { flexGrow: 1, flexBasis: 0, minWidth: 0, minHeight: 88, gap: 6,
    alignItems: 'center', justifyContent: 'center', paddingVertical: 10, paddingHorizontal: 5,
    borderWidth: 1, borderColor: palette.line, borderRadius: 17, backgroundColor: palette.white },
  tileEmphasized: { backgroundColor: palette.accentSoft, borderColor: '#CADDBF' },
  tileIcon: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center' },
  plus: { position: 'absolute', right: -4, bottom: -3, width: 17, height: 17, borderRadius: 9,
    backgroundColor: palette.deep, alignItems: 'center', justifyContent: 'center' },
  tileTitle: { color: palette.deep, fontSize: 14, fontWeight: '800', textAlign: 'center' },
  stacked: { flexDirection: 'column' },
  pressed: { opacity: 0.82 }
});
