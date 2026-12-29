import { StyleSheet } from 'react-native'
import { colors, darkColors, hitTarget, radii, type Palette } from '../theme'
import { useTheme } from './Appearance'

function createStyles(c: Palette) {
  return StyleSheet.create({
    sheet: { flex: 1, backgroundColor: c.paper },
    sheetBody: { gap: 18, padding: 18, paddingBottom: 48, width: '100%', maxWidth: 640, alignSelf: 'center' },
    sheetHeader: {
      paddingHorizontal: 18,
      paddingVertical: 8,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderColor: c.line,
      backgroundColor: c.field,
    },
    field: {
      backgroundColor: c.field,
      borderColor: c.border,
      borderWidth: 1,
      borderRadius: radii.control,
      paddingHorizontal: 12,
      paddingVertical: 10,
      color: c.navy,
      fontSize: 16,
      minHeight: 48,
    },
    link: { color: c.primary, fontSize: 16, fontWeight: '600' },
    tap: { minHeight: hitTarget.minSize, justifyContent: 'center', paddingHorizontal: 3 },
    rule: { backgroundColor: c.line, height: StyleSheet.hairlineWidth },
    options: { gap: 8 },
    line: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 10 },
    grow: { flex: 1 },
    action: {
      minHeight: hitTarget.minSize,
      borderRadius: radii.control,
      paddingHorizontal: 14,
      paddingVertical: 12,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: c.primary,
      overflow: 'hidden',
    },
    secondary: { backgroundColor: c.soft },
    danger: { backgroundColor: c.error },
    disabled: { opacity: 0.5 },
    pressed: { opacity: 0.72 },
    actionText: { color: c.onPrimary, fontSize: 16, fontWeight: '600', textAlign: 'center' },
    dark: { color: c.navy },
    notice: { borderRadius: 15, gap: 6, padding: 14, backgroundColor: c.tint },
    warning: { backgroundColor: c.caution },
    card: { padding: 16, borderRadius: 16, backgroundColor: c.field, gap: 12 },
    title: { fontSize: 18, fontWeight: '700', color: c.navy, lineHeight: 24 },
    label: { fontSize: 13, color: c.muted, lineHeight: 18, fontWeight: '500' },
    text: { fontSize: 16, color: c.navy, lineHeight: 22 },
    problem: { color: c.error, lineHeight: 21, fontSize: 15, fontWeight: '600' },
    tag: { color: c.primary, fontSize: 14, fontWeight: '600' },
    separator: { borderTopColor: c.line, borderTopWidth: StyleSheet.hairlineWidth, paddingTop: 12 },
    pin: { width: 16, height: 16, borderRadius: 8, borderColor: c.primary, borderWidth: 2 },
    small: { fontSize: 14, lineHeight: 20, color: c.muted },
  })
}
const light = createStyles(colors)
const dark = createStyles(darkColors)

export function useStyles() {
  return useTheme().dark ? dark : light
}

export function themed<T>(make: (palette: Palette) => T) {
  const day = make(colors)
  const night = make(darkColors)
  return function useThemedStyles() {
    return useTheme().dark ? night : day
  }
}
