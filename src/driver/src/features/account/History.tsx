import { useCallback, useState } from 'react'
import { Text, View } from 'react-native'
import { money } from '../../core/models/driver'
import { pickupLabel } from '../../core/models/pickup'
import type { DriverRepository } from '../../core/repositories/driver'
import { Action, Link, Problem, Sheet } from '../../core/ui/controls'
import { styles } from '../../core/ui/styles'
import { Rating } from '../../core/ui/Rating'
import { useRead } from '../../core/ui/useRequest'

type Props = { repository: DriverRepository; driverId: string; expire: () => void; close: () => void }

function Page({
  repository,
  driverId,
  expire,
  offset,
  show,
  wait,
  pending,
}: { pending: boolean; wait: (busy: boolean) => void; offset: number; show: (n: number) => void } & Omit<
  Props,
  'close'
>) {
  const load = useCallback(() => repository.history(offset), [repository, offset])
  const { value, error, busy, refresh } = useRead(load, expire)
  const [rating, rate] = useState('')
  const [rated, success] = useState('')
  return (
    <>
      <Problem message={error} />
      {error && <Action label="Retry" onPress={refresh} disabled={busy} />}
      {busy && !value && <Text style={styles.small}>Loading past rides…</Text>}
      {!!value && !value.rides.length && (
        <Text style={styles.text}>No closed or canceled rides on this page.</Text>
      )}
      {value?.rides.map((r) => (
        <View key={r.id} style={styles.card}>
          <View style={styles.line}>
            <Text style={[styles.label, styles.grow]}>{r.id}</Text>
            <Text style={styles.tag}>{r.progress === 'completed' ? 'Completed' : 'Canceled'}</Text>
          </View>
          <Text style={styles.title}>{pickupLabel(r.pickupAt)}</Text>
          <Text style={styles.text}>
            {r.service} · {r.method}
          </Text>
          {r.total !== undefined && (
            <Text style={styles.text}>
              Fare {money(r.total)}
              {r.commission !== undefined ? '   ·   Commission ' + money(r.commission) : ''}
            </Text>
          )}
          {!!r.stars && (
            <Text style={styles.text}>
              Dispatch · {r.stars}/5{r.comment ? ' · ' + r.comment : ''}
            </Text>
          )}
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
      ))}
      <View style={styles.line}>
        {offset > 0 && (
          <Action disabled={pending} label="Newer" tone="secondary" onPress={() => show(offset - 25)} />
        )}
        {value?.more && (
          <Action disabled={pending} label="Older" tone="secondary" onPress={() => show(offset + 25)} />
        )}
      </View>
    </>
  )
}
export function History({ close, ...props }: Props) {
  const [offset, show] = useState(0)
  const [pending, wait] = useState(false)
  return (
    <Sheet title="Ride history" onClose={close} busy={pending}>
      <Page wait={wait} pending={pending} key={offset} offset={offset} show={show} {...props} />
    </Sheet>
  )
}
