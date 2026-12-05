import React, { useContext, useEffect, useRef } from 'react';
import { Animated, Easing, Modal, Platform, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { Button, Copy, Direction, LedgerBackdrop, Row, palette } from './ui';

const tones = {
  confirm: { icon: 'help-outline', background: palette.accent, foreground: palette.deep },
  danger: { icon: 'trash-outline', background: palette.blush, foreground: palette.red },
  error: { icon: 'alert-outline', background: palette.blush, foreground: palette.red },
  success: { icon: 'checkmark', background: palette.accent, foreground: palette.deep },
  info: { icon: 'information', background: palette.accentSoft, foreground: palette.deep },
  reminder: { icon: 'notifications-outline', background: palette.accent, foreground: palette.deep }
};

function FeedbackIcon({ tone, compact }) {
  const { icon, background, foreground } = tones[tone];
  return <View style={[feedback.icon, compact && feedback.compactIcon, { backgroundColor: background }]}>
    <Ionicons name={icon} size={compact ? 21 : 25} color={foreground} />
  </View>;
}

export function FeedbackDialog({ dialog, dismiss }) {
  if (!dialog) return null;
  return <Modal transparent visible animationType="fade" onRequestClose={dismiss}
    statusBarTranslucent={Platform.OS === 'android'} navigationBarTranslucent={Platform.OS === 'android'}>
    <View style={feedback.overlay}>
      <Pressable accessible={false} style={StyleSheet.absoluteFill} onPress={dismiss} />
      <View accessible={false} accessibilityViewIsModal style={feedback.dialog}>
        <ScrollView style={feedback.dialogScroll} contentContainerStyle={feedback.dialogContent}
          keyboardShouldPersistTaps="handled" bounces={false}>
          <LedgerBackdrop />
          <FeedbackIcon tone={dialog.tone} />
          <Copy accessibilityRole="header" style={feedback.dialogTitle}>{dialog.title}</Copy>
          {!!dialog.message && <Copy style={feedback.dialogText}>{dialog.message}</Copy>}
        </ScrollView>
        <View style={feedback.dialogActions}>
          <Button kind={dialog.tone === 'danger' ? 'danger' : 'solid'} onPress={dialog.onConfirm || dismiss}>
            {dialog.confirmText}
          </Button>
          {!!dialog.cancelText && <Button kind="inset" onPress={dismiss}>{dialog.cancelText}</Button>}
        </View>
      </View>
    </View>
  </Modal>;
}

export function FeedbackBanner({ title, message, tone, action, onAction, closeLabel, onClose, style }) {
  return <View style={[feedback.banner, style]}>
    <Row style={{ alignItems: message ? 'flex-start' : 'center' }}>
      <FeedbackIcon tone={tone} compact />
      <View style={{ flex: 1, minWidth: 0 }} accessibilityLiveRegion="polite">
        <Copy style={feedback.bannerTitle}>{title}</Copy>
        {!!message && <Copy style={feedback.bannerText}>{message}</Copy>}
      </View>
      {action && !message && <Button kind="inset" onPress={onAction} style={feedback.bannerButton}>{action}</Button>}
      {onClose && <Pressable accessibilityRole="button" accessibilityLabel={closeLabel} onPress={onClose}
        style={feedback.close}>
        <Ionicons name="close" size={20} color={palette.onDark} />
      </Pressable>}
    </Row>
    {action && message && <Button kind="inset" onPress={onAction} style={feedback.bannerButton}>{action}</Button>}
  </View>;
}

export function UndoBanner({ title, action, onAction, until, duration, disabled, style }) {
  const rtl = useContext(Direction);
  const progress = useRef(new Animated.Value(1)).current;
  useEffect(() => {
    const remaining = Math.min(duration, Math.max(0, until - Date.now()));
    progress.setValue(remaining / duration);
    const animation = Animated.timing(progress, {
      toValue: 0, duration: remaining, easing: Easing.linear, useNativeDriver: true
    });
    animation.start();
    return () => animation.stop();
  }, [duration, progress, until]);

  return <View style={[feedback.undo, style]}>
    <LedgerBackdrop />
    <Row style={feedback.undoRow}>
      <FeedbackIcon tone="success" compact />
      <View accessibilityLiveRegion="polite" style={feedback.undoTitle}>
        <Copy style={feedback.bannerTitle}>{title}</Copy>
      </View>
      <Button label={action} icon="arrow-undo-outline" kind="solid" onPress={onAction}
        disabled={disabled} style={feedback.undoAction}>{action}</Button>
    </Row>
    <View accessible={false} pointerEvents="none" style={feedback.undoTrack}>
      <Animated.View style={[feedback.undoProgress, {
        transform: [{ scaleX: progress }], transformOrigin: rtl ? 'right center' : 'left center'
      }]} />
    </View>
  </View>;
}

const feedback = StyleSheet.create({
  overlay: { flex: 1, backgroundColor: '#101C17A8', justifyContent: 'center', alignItems: 'center', padding: 20 },
  dialog: { width: '100%', maxWidth: 420, maxHeight: '86%', backgroundColor: palette.deep, borderRadius: 27,
    borderWidth: 1, borderColor: palette.darkInset, overflow: 'hidden' },
  dialogScroll: { flexGrow: 0, flexShrink: 1 },
  dialogContent: { padding: 20, gap: 11, overflow: 'hidden' },
  dialogTitle: { fontSize: 24, fontWeight: '800', color: palette.white },
  dialogText: { color: palette.onDark, lineHeight: 25 },
  dialogActions: { gap: 8, paddingHorizontal: 20, paddingBottom: 20 },
  icon: { width: 48, height: 48, borderRadius: 24, alignItems: 'center', justifyContent: 'center' },
  compactIcon: { width: 38, height: 38, borderRadius: 19 },
  banner: { backgroundColor: palette.deep, borderColor: palette.darkInset, borderWidth: 1, borderRadius: 20,
    padding: 12, gap: 8 },
  bannerTitle: { color: palette.white, fontSize: 16, fontWeight: '800' },
  bannerText: { color: palette.onDark, fontSize: 15, marginTop: 3, lineHeight: 21 },
  bannerButton: { minHeight: 48 },
  undo: { borderRadius: 22, borderWidth: 1, borderColor: palette.darkInset, backgroundColor: palette.deep,
    paddingHorizontal: 12, paddingTop: 6, paddingBottom: 10, gap: 4, overflow: 'hidden' },
  undoRow: { alignItems: 'center', gap: 10 },
  undoTitle: { flex: 1, minWidth: 0 },
  undoAction: { maxWidth: '55%', borderRadius: 16, paddingHorizontal: 12, paddingVertical: 7 },
  undoTrack: { height: 3, borderRadius: 2, backgroundColor: palette.darkInset, overflow: 'hidden' },
  undoProgress: { height: '100%', backgroundColor: palette.accent },
  close: { width: 44, height: 44, borderRadius: 22, backgroundColor: palette.darkInset,
    alignItems: 'center', justifyContent: 'center' }
});
