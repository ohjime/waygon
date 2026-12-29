import { useTheme } from './Appearance'
import { useEffect, useState } from 'react'
import { Pressable, Text, View } from 'react-native'
import type { DriverRepository } from '../repositories/driver'
import { Action, Field, Problem } from './controls'
import { useWrite } from './useRequest'
import { useStyles } from './styles'

export function Rating({
  repository,
  driverId,
  id,
  expire,
  onRated,
  onBusy,
  connected = true,
}: {
  repository: DriverRepository
  driverId: string
  id: string
  expire: () => void
  onRated: () => void
  onBusy: (busy: boolean) => void
  connected?: boolean
}) {
  const styles = useStyles()
  const { palette: c } = useTheme()
  const [stars, rate] = useState(0)
  const [comment, edit] = useState('')
  const write = useWrite<void>(repository.requestId, expire)
  useEffect(() => {
    onBusy(write.busy)
    return () => onBusy(false)
  }, [write.busy, onBusy])
  return (
    <View style={styles.options}>
      <Text style={styles.text}>Rate this ride</Text>
      <View style={styles.line}>
        {[1, 2, 3, 4, 5].map((n) => (
          <Pressable
            accessibilityRole="radio"
            accessibilityLabel={n + (n === 1 ? ' star' : ' stars')}
            accessibilityState={{ checked: n === stars, disabled: write.locked }}
            key={n}
            style={[styles.tap, { minWidth: 32, alignItems: 'center' }]}
            disabled={write.locked}
            onPress={() => rate(n)}
          >
            <Text style={{ fontSize: 30, color: n <= stars ? c.star : c.subtle }}>
              {n <= stars ? '★' : '☆'}
            </Text>
          </Pressable>
        ))}
      </View>
      <Field
        label="Feedback (optional)"
        value={comment}
        maxLength={500}
        onChangeText={edit}
        editable={!write.locked}
      />
      <Problem message={write.error} />
      <Action
        label={write.retry ? 'Retry rating' : 'Submit rating'}
        disabled={!connected || write.busy || !stars}
        onPress={
          write.retry ??
          (() => write.save((key) => repository.rate(id, driverId, stars, comment, key), onRated))
        }
      />
    </View>
  )
}
