import React, { createContext, useContext, useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';

export const Direction = createContext(false);
export const FieldFocus = createContext(null);
export const palette = {
  canvas: '#F2F6EE', white: '#FEFFF9', ink: '#172720', muted: '#506158',
  deep: '#172B23', darkInset: '#294237', accent: '#B8F360', accentSoft: '#EAF6D7', onDark: '#D0DED1',
  green: '#206040', mint: '#E1EFDF', line: '#D8E3D6',
  red: '#98382D', blush: '#F8E7E2', warm: '#F3EAD3', lossOnDark: '#FFD3C8'
};
export const signs = {
  customers: 'arrow-down-circle-outline', suppliers: 'arrow-up-circle-outline', report: 'bar-chart-outline',
  credit_given: 'person-add-outline', payment_received: 'cash-outline', stock_credit: 'cube-outline',
  cash_stock: 'cube-outline', payment_made: 'wallet-outline', sale: 'cart-outline', expense: 'receipt-outline'
};
export const amountColor = type => ['payment_made', 'expense', 'cash_stock', 'stock_credit'].includes(type)
  ? palette.red : palette.green;
export function Copy({ children, style, ...props }) {
  const rtl = useContext(Direction);
  return <Text {...props} style={[styles.copy, { writingDirection: rtl ? 'rtl' : 'ltr', textAlign: rtl ? 'right' : 'left' }, style]}>{children}</Text>;
}
export function Row({ children, style }) {
  const rtl = useContext(Direction);
  return <View style={[styles.row, { flexDirection: rtl ? 'row-reverse' : 'row' }, style]}>{children}</View>;
}
export function LedgerBackdrop() {
  const rtl = useContext(Direction);
  return <View pointerEvents="none" accessible={false}
    style={[styles.backdrop, rtl ? { left: -57 } : { right: -57 }]}>
    <View style={styles.outerCurve} />
    <View style={styles.innerCurve} />
  </View>;
}
export function Button({ children, icon, label, onPress, kind = 'plain', disabled, style }) {
  const solid = kind === 'solid';
  const inset = kind === 'inset';
  const isDisabled = Boolean(disabled);
  const color = inset ? palette.white : kind === 'danger' ? palette.red : palette.deep;
  return <Pressable onPress={onPress} disabled={isDisabled} accessibilityRole="button" accessibilityLabel={label}
    style={({ pressed }) => [styles.button, solid && styles.solid, inset && styles.inset, kind === 'danger' && styles.danger,
      (pressed || isDisabled) && { opacity: isDisabled ? 0.48 : 0.74 }, style]}>
    <Row style={{ justifyContent: 'center', gap: 9 }}>
      {icon && <Ionicons name={icon} size={23} color={color} />}
      {children != null && children !== '' &&
        <Copy style={{ color, fontSize: 17, flexShrink: 1, fontWeight: '700' }}>{children}</Copy>}
    </Row>
  </Pressable>;
}
export function Field({ label, labelStyle, inputStyle, icon, onFocus, onBlur, placeholderTextColor, ...props }) {
  const rtl = useContext(Direction);
  const revealField = useContext(FieldFocus);
  const [focused, setFocused] = useState(false);
  return <View style={{ gap: 6 }}><Copy style={[{ fontWeight: '700' }, labelStyle]}>{label}</Copy>
    <View style={{ justifyContent: 'center' }}>
      <TextInput {...props} accessibilityLabel={label} placeholderTextColor={placeholderTextColor || palette.muted}
        onFocus={event => { setFocused(true); onFocus?.(event); revealField?.(); }}
        onBlur={event => { setFocused(false); onBlur?.(event); }}
        style={[styles.input, { textAlign: rtl ? 'right' : 'left' },
          icon && (rtl ? { paddingRight: 46 } : { paddingLeft: 46 }), inputStyle, focused && styles.inputFocus]} />
      {icon && <View pointerEvents="none" style={[{ position: 'absolute' }, rtl ? { right: 15 } : { left: 15 }]}>
        <Ionicons name={icon} size={21} color={palette.muted} />
      </View>}
    </View>
  </View>;
}
export const styles = StyleSheet.create({
  copy: { color: palette.ink, fontSize: 17 },
  row: { alignItems: 'center', gap: 12 },
  button: { minHeight: 56, justifyContent: 'center', backgroundColor: palette.white, borderRadius: 17,
    borderWidth: 1, borderColor: palette.line, paddingHorizontal: 13, paddingVertical: 8 },
  solid: { backgroundColor: palette.accent, borderColor: palette.accent },
  inset: { backgroundColor: palette.darkInset, borderColor: '#456055' },
  danger: { backgroundColor: palette.blush, borderColor: palette.blush },
  input: { minHeight: 56, paddingHorizontal: 15, backgroundColor: palette.white, borderRadius: 15,
    borderWidth: 1, borderColor: palette.line, color: palette.ink, fontSize: 20 },
  inputFocus: { borderColor: palette.green },
  panel: { padding: 16, borderRadius: 20, gap: 13, borderWidth: 1, borderColor: palette.line, backgroundColor: palette.white },
  display: { fontSize: 32, fontWeight: '800', lineHeight: 43 },
  section: { fontSize: 23, fontWeight: '800' },
  muted: { color: palette.muted, fontSize: 15 },
  number: { fontWeight: '800', fontSize: 29, writingDirection: 'ltr', fontVariant: ['tabular-nums'] },
  iconBox: { width: 56, height: 56, borderRadius: 17, alignItems: 'center', justifyContent: 'center' },
  backdrop: { position: 'absolute', top: -67, width: 237, height: 237, justifyContent: 'center', alignItems: 'center' },
  outerCurve: { position: 'absolute', width: 231, height: 231, borderRadius: 116, borderWidth: 1, borderColor: '#B8F36026' },
  innerCurve: { width: 180, height: 180, borderRadius: 90, borderWidth: 1, borderColor: '#B8F36038' }
});
