import React, { useContext, useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, Animated, Easing, Pressable, StyleSheet, useWindowDimensions, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import Svg, { Path } from 'react-native-svg';
import { Copy, Direction, Row, palette, signs } from './ui';

const tabs = [
  ['home', 'home-outline'], ['report', signs.report],
  ['expense', signs.expense], ['settings', 'settings-outline']
];
const sideInset = 9;
const railTop = 20;
const buttonSize = 44;
const railColor = palette.deep;
const activeColor = palette.accent;

function railOutline(width, height, center) {
  const firstCenter = sideInset + (width - 2 * sideInset) / (2 * tabs.length);
  const radius = 12;
  const shoulder = Math.min(37, firstCenter - radius);
  const x = Math.max(firstCenter, Math.min(center, width - firstCenter));
  const depth = railTop + 29;
  return [
    `M ${radius} ${railTop} H ${x - shoulder}`,
    `C ${x - shoulder + 9} ${railTop}, ${x - shoulder + 5} ${depth}, ${x} ${depth}`,
    `C ${x + shoulder - 5} ${depth}, ${x + shoulder - 9} ${railTop}, ${x + shoulder} ${railTop}`,
    `H ${width - radius} Q ${width} ${railTop}, ${width} ${railTop + radius}`,
    `V ${height - radius} Q ${width} ${height}, ${width - radius} ${height}`,
    `H ${radius} Q 0 ${height}, 0 ${height - radius}`,
    `V ${railTop + radius} Q 0 ${railTop}, ${radius} ${railTop} Z`
  ].join(' ');
}

export default function AppNavbar({ currentTab, onTab, t }) {
  const rtl = useContext(Direction);
  const { fontScale } = useWindowDimensions();
  const [width, setWidth] = useState(0);
  const [center, setCenter] = useState(0);
  const [reduceMotion, setReduceMotion] = useState(false);
  const [motion] = useState(() => new Animated.Value(0));
  const previousWidth = useRef(0);
  const active = Math.max(0, tabs.findIndex(([id]) => id === currentTab));
  const visualIndex = rtl ? tabs.length - 1 - active : active;
  const height = 86 + Math.max(0, fontScale - 1) * 26;
  const target = sideInset + (visualIndex + 0.5) * (width - 2 * sideInset) / tabs.length;

  useEffect(() => {
    const listener = motion.addListener(({ value }) => setCenter(value));
    return () => motion.removeListener(listener);
  }, [motion]);

  useEffect(() => {
    let mounted = true;
    AccessibilityInfo.isReduceMotionEnabled().then(value => { if (mounted) setReduceMotion(value); }).catch(() => {});
    const preference = AccessibilityInfo.addEventListener('reduceMotionChanged', setReduceMotion);
    return () => { mounted = false; preference.remove(); };
  }, []);

  useEffect(() => {
    if (width <= 2 * sideInset) return;
    const resized = previousWidth.current !== width;
    previousWidth.current = width;
    if (resized || reduceMotion) {
      motion.setValue(target);
      return;
    }
    const animation = Animated.timing(motion, {
      toValue: target, duration: 220, easing: Easing.out(Easing.cubic), useNativeDriver: false
    });
    animation.start();
    return () => animation.stop();
  }, [motion, reduceMotion, target, width]);

  return <View onLayout={event => setWidth(event.nativeEvent.layout.width)} style={[nav.dock, { height }]}>
    {width > 2 * sideInset && <>
      <View pointerEvents="none" style={StyleSheet.absoluteFill}>
        <Svg width={width} height={height} accessible={false}>
          <Path d={railOutline(width, height, center || target)} fill={railColor} />
        </Svg>
      </View>
      <View pointerEvents="none" accessible={false}
        style={[nav.activeButton, { left: (center || target) - buttonSize / 2 }]}>
        <Ionicons name={tabs[active][1]} size={25} color={railColor} />
      </View>
    </>}
    <Row style={nav.tabs}>
      {tabs.map(([id, icon], index) => {
        const selected = index === active;
        return <Pressable key={id} accessibilityRole="tab" accessibilityLabel={t(id)}
          accessibilityState={{ selected }} onPress={() => onTab(id)}
          style={({ pressed }) => [nav.tab, pressed && nav.pressed]}>
          <View style={nav.iconSlot}>
            {!selected && <Ionicons name={icon} size={22} color={palette.onDark} />}
          </View>
          <Copy numberOfLines={2} style={[nav.label, selected && nav.activeLabel]}>{t(id)}</Copy>
        </Pressable>;
      })}
    </Row>
  </View>;
}

const nav = StyleSheet.create({
  dock: { marginHorizontal: 14, marginTop: 4, marginBottom: 6 },
  tabs: { position: 'absolute', top: 0, bottom: 0, left: sideInset, right: sideInset, gap: 0, alignItems: 'stretch' },
  tab: { flex: 1, alignItems: 'center', minWidth: 0, paddingHorizontal: 2, paddingTop: 24, gap: 3 },
  iconSlot: { width: 33, height: 28, alignItems: 'center', justifyContent: 'center' },
  activeButton: {
    position: 'absolute', top: 0, width: buttonSize, height: buttonSize, borderRadius: buttonSize / 2,
    backgroundColor: activeColor, alignItems: 'center', justifyContent: 'center'
  },
  label: { fontSize: 11, color: palette.onDark, textAlign: 'center', fontWeight: '600' },
  activeLabel: { color: palette.accent, fontWeight: '800' },
  pressed: { opacity: 0.72 }
});
