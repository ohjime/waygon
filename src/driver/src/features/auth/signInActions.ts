import { StyleSheet } from 'react-native'
import { colors, radii } from '../../core/theme'

export const styles = StyleSheet.create({
  actions: { gap: 12 },
  primary: {
    minHeight: 50,
    borderRadius: radii.control,
    backgroundColor: colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  label: { color: colors.field, fontWeight: '600', fontSize: 16 },
  code: { color: colors.navy, textAlign: 'center', fontSize: 25, fontWeight: '700', letterSpacing: 2 },
  address: { color: colors.primary, fontWeight: '600', textAlign: 'center' },
  body: { color: colors.muted, lineHeight: 22, fontSize: 15 },
  error: { color: colors.error, fontSize: 15 },
  cancel: { minHeight: 44, justifyContent: 'center' },
})
