import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { useCallback, useState } from 'react'
import { KeyboardAvoidingView, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native'
import { money, type HistoryItem } from '../../core/models/driver'
import { pickupLabel } from '../../core/models/pickup'
import type { DriverRepository } from '../../core/repositories/driver'
import { useTheme } from '../../core/ui/Appearance'
import { Action, Link, Problem } from '../../core/ui/controls'
import { Header, Icon, Page } from '../../core/ui/Navigation'
import { Rating } from '../../core/ui/Rating'
import { useStyles } from '../../core/ui/styles'
import { useRead } from '../../core/ui/useRequest'

type Props = {
  repository: DriverRepository
  driverId: string
  expire: () => void
  close: () => void
  ratings: boolean
}

function Stars({ ride }: { ride: HistoryItem }) {
  const { palette: c } = useTheme()
  const styles = useStyles()
  if (!ride.stars) return null
  return (
    <View style={{ gap: 5 }}>
      <View style={styles.line}>
        <Text style={[styles.text, styles.grow]}>Dispatch</Text>
        <Text accessibilityLabel={ride.stars + ' out of 5 stars'} style={{ fontSize: 18, color: c.star }}>
          {'★'.repeat(ride.stars)}
          {'☆'.repeat(5 - ride.stars)}
        </Text>
      </View>
      {!!ride.comment && <Text style={styles.text}>{ride.comment}</Text>}
    </View>
  )
}

function HistoryPage({
  repository,
  driverId,
  expire,
  ratings,
  offset,
  show,
  wait,
  pending,
}: {
  pending: boolean
  wait: (busy: boolean) => void
  offset: number
  show: (n: number) => void
} & Omit<Props, 'close'>) {
  const load = useCallback(() => repository.history(offset), [repository, offset])
  const { value, error, busy, refresh } = useRead(load, expire)
  const [expanded, expand] = useState('')
  const [rating, rate] = useState('')
  const [rated, success] = useState('')
  const { palette: c } = useTheme()
  const styles = useStyles()
  const rows = value?.rides.filter((r) => !ratings || r.stars)
  const paginated = offset > 0 || value?.more
  return (
    <ScrollView contentContainerStyle={{ paddingBottom: 28 }} keyboardShouldPersistTaps="handled">
      <Problem message={error} />
      {!!error && <Action label="Retry" onPress={refresh} disabled={busy} />}
      {busy && !value && <Text style={[styles.small, s.padding]}>Loading…</Text>}
      {!!rows && (
        <View style={[styles.line, s.section]}>
          <Text style={[styles.label, styles.grow, { fontWeight: '700' }]}>
            {paginated
              ? 'RIDES ' + (offset + 1) + '–' + (offset + value!.rides.length)
              : ratings
                ? 'ALL RATINGS'
                : 'ALL RIDES'}
          </Text>
          <Text style={styles.label}>
            {rows.length} {ratings ? 'rating' : 'ride'}
            {rows.length === 1 ? '' : 's'}
          </Text>
        </View>
      )}
      {rows?.length === 0 && (
        <Text style={[styles.text, s.padding]}>
          {ratings
            ? paginated
              ? 'No ratings for these rides.'
              : 'No ratings yet.'
            : 'No closed or canceled rides yet.'}
        </Text>
      )}
      {rows?.map((r) => {
        const open = expanded === r.id
        return (
          <View key={r.id} style={{ backgroundColor: c.field, borderBottomWidth: 1, borderColor: c.line }}>
            {ratings ? (
              <View style={[s.padding, styles.options]}>
                <Stars ride={r} />
                <Text style={styles.label}>
                  {pickupLabel(r.pickupAt, true)} · {r.id}
                </Text>
              </View>
            ) : (
              <>
                <Pressable
                  onPress={() => expand(open ? '' : r.id)}
                  accessibilityRole="button"
                  accessibilityState={{ expanded: open, disabled: pending }}
                  disabled={pending}
                  android_ripple={{ color: c.soft }}
                  style={({ pressed }) => [s.padding, styles.options, pressed && styles.pressed]}
                >
                  <View style={styles.line}>
                    <Text style={[styles.small, { flexGrow: 1 }]}>{pickupLabel(r.pickupAt, true)}</Text>
                    {r.total !== undefined && (
                      <Text
                        accessibilityLabel={'Fare ' + money(r.total)}
                        style={[styles.title, { color: c.primary, fontVariant: ['tabular-nums'] }]}
                      >
                        CA{money(r.total)}
                      </Text>
                    )}
                  </View>
                  <View style={styles.line}>
                    <View style={styles.grow}>
                      <Text style={[styles.text, { fontWeight: '600' }]}>{r.service}</Text>
                      <Text style={styles.label}>
                        {r.id} · {r.progress === 'completed' ? r.method : 'Canceled'}
                      </Text>
                    </View>
                    <Icon name={open ? 'expand' : 'collapse'} color={c.subtle} size={16} />
                  </View>
                </Pressable>
                {open && (
                  <View style={{ paddingHorizontal: 18, gap: 10, paddingBottom: 16 }}>
                    <Text style={styles.tag}>{r.progress === 'completed' ? 'Completed' : 'Canceled'}</Text>
                    {r.commission !== undefined && (
                      <Text style={styles.text}>Commission {money(r.commission)}</Text>
                    )}
                    <Stars ride={r} />
                    {r.progress === 'completed' &&
                      (r.rated || r.id === rated ? (
                        <Text style={styles.tag}>Rating submitted</Text>
                      ) : rating === r.id ? (
                        <Rating
                          repository={repository}
                          id={r.id}
                          driverId={driverId}
                          expire={expire}
                          onBusy={wait}
                          onRated={() => {
                            success(r.id)
                            rate('')
                            refresh()
                          }}
                        />
                      ) : (
                        <Link disabled={pending} label="Rate ride" onPress={() => rate(r.id)} />
                      ))}
                  </View>
                )}
              </>
            )}
          </View>
        )
      })}
      {paginated && (
        <View style={[styles.line, s.padding]}>
          {offset > 0 && (
            <Action disabled={pending} label="Newer" tone="secondary" onPress={() => show(offset - 25)} />
          )}
          {value?.more && (
            <Action disabled={pending} label="Older" tone="secondary" onPress={() => show(offset + 25)} />
          )}
        </View>
      )}
    </ScrollView>
  )
}

export function History({ close, ...props }: Props) {
  const insets = useSafeAreaInsets()
  const [offset, show] = useState(0)
  const [pending, wait] = useState(false)
  return (
    <Page close={close} busy={pending}>
      <Header title={props.ratings ? 'Ratings' : 'Ride history'} back={close} busy={pending} />
      <KeyboardAvoidingView style={{ flex: 1 }} behavior="padding" keyboardVerticalOffset={insets.top}>
        <HistoryPage wait={wait} pending={pending} key={offset} offset={offset} show={show} {...props} />
      </KeyboardAvoidingView>
    </Page>
  )
}

const s = StyleSheet.create({
  padding: { paddingHorizontal: 18, paddingVertical: 15 },
  section: { paddingHorizontal: 18, paddingVertical: 10 },
})
