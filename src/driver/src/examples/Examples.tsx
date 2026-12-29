import { themed } from '../core/ui/styles'
import { useState } from 'react'
import { Pressable, StyleSheet, Text, View } from 'react-native'
import { hitTarget, radii } from '../core/theme'
import type { ExamplesRepository } from '../core/repositories/examples'

type Props = {
  repository: ExamplesRepository
  onExpired: () => void
}

export function Examples({ repository, onExpired }: Props) {
  const styles = useScreenStyles()
  const [expanded, setExpanded] = useState(false)
  const [pending, setPending] = useState<keyof ExamplesRepository | null>(null)
  const [result, setResult] = useState('')
  const [failed, setFailed] = useState(false)

  async function run(action: keyof ExamplesRepository) {
    if (pending) return
    setPending(action)
    setResult('')
    setFailed(false)
    try {
      const data = await repository[action]()
      if (data === 'expired') return onExpired()
      if (Array.isArray(data)) {
        setResult(data.map(d => d.driver + ' · ' + d.kilometers.toFixed(2) + ' km').join('\n') || 'No drivers within 5 km.')
      } else {
        setResult(data.winner + ' claimed the ride. ' + data.other + ' missed it.')
      }
    } catch {
      setFailed(true)
    } finally {
      setPending(null)
    }
  }

  return (
    <View style={styles.panel}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Examples"
        accessibilityState={{ expanded }}
        style={styles.toggle}
        onPress={() => setExpanded(!expanded)}
      >
        <Text style={styles.title}>Examples</Text>
        <Text style={styles.symbol}>{expanded ? '−' : '+'}</Text>
      </Pressable>
      {expanded && (
        <View style={styles.body}>
          <Text style={styles.note}>Try a 5 km search or race two drivers for one ride. Each race starts fresh with sample data.</Text>
          {(['nearby', 'claim'] as const).map(action => (
            <Pressable
              key={action}
              accessibilityRole="button"
              disabled={!!pending}
              accessibilityState={{ busy: pending === action, disabled: !!pending }}
              onPress={() => run(action)}
              style={({ pressed }) => [styles.button, pressed && styles.pressed, !!pending && styles.disabled]}
            >
              <Text style={styles.action}>
                {pending === action ? 'Running…' : action === 'nearby' ? 'Find nearby drivers' : 'Run a claim race'}
              </Text>
            </Pressable>
          ))}
          {!!result && <Text accessibilityLiveRegion="polite" style={styles.result}>{result}</Text>}
          {failed && <Text accessibilityRole="alert" style={styles.error}>Couldn’t run this example. Please try again.</Text>}
        </View>
      )}
    </View>
  )
}

const useScreenStyles = themed((colors) => StyleSheet.create({
  panel: {
    marginTop: 24,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: 16,
    backgroundColor: colors.field,
    paddingHorizontal: 18,
  },
  toggle: { minHeight: 60, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  title: { fontSize: 18, fontWeight: '700', color: colors.navy },
  symbol: { color: colors.primary, fontSize: 26 },
  body: { gap: 12, paddingBottom: 18 },
  note: { color: colors.muted, fontSize: 15, lineHeight: 22 },
  button: {
    minHeight: hitTarget.minSize,
    borderRadius: radii.control,
    backgroundColor: colors.navy,
    padding: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  action: { color: colors.field, fontSize: 16, fontWeight: '600' },
  pressed: { backgroundColor: colors.hover },
  disabled: { opacity: 0.65 },
  result: { color: colors.primary, fontWeight: '600', fontSize: 16, lineHeight: 24 },
  error: { color: colors.error, fontSize: 15, lineHeight: 22 },
}))
