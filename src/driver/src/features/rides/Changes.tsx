import { useState } from 'react'
import { Text, View } from 'react-native'
import type { Ride } from '../../core/models/rides'
import { maxStops, type ChangeTrip, type Permissions, type Stop } from '../../core/models/driver'
import { Action, Field, Link, Problem, Sheet } from '../../core/ui/controls'
import { useStyles } from '../../core/ui/styles'
import type { Shift } from './shift'

export type Kind = ChangeTrip['action']
export const labels: Record<Kind, string> = {
  stop: 'Complete stop',
  cancel: 'Cancel ride',
  reject: 'Release ride',
  update: 'Edit ride',
}
export function allowed(ride: Ride, p: Permissions, kind: Kind) {
  if (ride.progress === 'completed') return false
  if (kind === 'cancel') return p.cancel && ride.progress !== 'in_progress'
  if (kind === 'reject') return p.reject && ride.progress === 'scheduled'
  if (kind === 'stop')
    return p.updateDetails && ride.progress === 'in_progress' && ride.stopsDone < (ride.stops?.length ?? 0)
  return p.updateDetails
}

type Props = {
  ride: Ride
  shift: Shift
  kind: Kind
  disabled: boolean
  connected: boolean
  close: () => void
  done: () => void
}
export function Changes({ ride: latest, shift, kind, disabled, connected, close, done }: Props) {
  const styles = useStyles()
  const [ride] = useState(latest)
  const stale = ride.version !== latest.version
  const [uncertain, hold] = useState(false)
  const [destination, change] = useState(ride.destination)
  const [notes, write] = useState(ride.driverNotes)
  const [stops, set] = useState<Stop[]>(ride.stops ?? [])
  const [review, confirm] = useState<{ change: ChangeTrip; key: string } | undefined>(() =>
    kind === 'update' ? undefined : { change: { action: kind }, key: shift.requestId() },
  )
  const [error, warn] = useState('')
  const [pending, wait] = useState(false)
  const [discard, ask] = useState(false)
  const edited =
    destination.trim() !== ride.destination || JSON.stringify(stops) !== JSON.stringify(ride.stops ?? [])
  const dirty = edited || notes !== ride.driverNotes
  const editing = kind === 'update'
  const invalid =
    editing && (!dirty || stops.length > maxStops || (!!ride.destination && !destination.trim()) || stops.some((s) => !s.address.trim()))
  const requestClose = () => {
    if (((editing && dirty) || uncertain) && !discard && !stale) ask(true)
    else close()
  }
  const question = {
    reject: 'Release this job for reassignment? The reservation will remain open.',
    cancel: 'Cancel this reservation for everyone? The fleet cancellation fee may apply.',
    stop: 'Mark stop ' + (ride.stopsDone + 1) + ' complete? ' + (stops[ride.stopsDone]?.address ?? ''),
    update: edited
      ? 'Change this route? Dispatch must review the fare before closing it.'
      : 'Share these driver notes with dispatch?',
  }[kind]
  function prepare() {
    warn('')
    const change: ChangeTrip =
      kind === 'update'
        ? {
            action: kind,
            destination: destination.trim(),
            notes,
            stops: stops.map((s) => ({ ...s, address: s.address.trim() })),
          }
        : { action: kind }
    confirm({ change, key: shift.requestId() })
  }
  async function submit() {
    if (!review || pending || disabled || stale) return
    wait(true)
    try {
      if (await shift.change(ride, review.change, review.key)) done()
      else {
        const state = shift.snapshot()
        hold(!state.connected)
        warn(state.error || 'The change could not be confirmed. Refresh your rides.')
      }
    } finally {
      wait(false)
    }
  }
  return (
    <Sheet title={labels[kind]} onClose={requestClose} busy={pending}>
      <Text style={styles.tag}>
        {ride.id} · {ride.pickup}
      </Text>
      {!connected && !discard && (
        <Action label="Reconnect" tone="secondary" disabled={pending} onPress={shift.refresh} />
      )}
      {stale && (
        <Problem message="This ride changed. Close this sheet and review the latest version before saving." />
      )}
      {discard && !stale ? (
        <>
          <Text style={styles.text}>
            {uncertain
              ? 'The change may have been saved. Check the latest ride before trying again.'
              : 'Discard the draft?'}
          </Text>
          <Action label="Keep editing" onPress={() => ask(false)} />
          <Action
            label={uncertain ? 'Close and check later' : 'Discard changes'}
            tone="secondary"
            onPress={close}
          />
        </>
      ) : editing && !review ? (
        <>
          {stops.map((stop, i) =>
            i < ride.stopsDone ? (
              <Text key={i} style={styles.small}>
                ✓ {stop.address}
              </Text>
            ) : (
              <View key={i} style={styles.options}>
                <Field
                  label={'Stop ' + (i + 1)}
                  maxLength={300}
                  value={stop.address}
                  onChangeText={(address) => set(stops.map((s, j) => (i === j ? { address } : s)))}
                />
                <View style={styles.line}>
                  {i > ride.stopsDone && (
                    <Link
                      label="Move up"
                      onPress={() => {
                        const list = [...stops]
                        list.splice(i - 1, 0, ...list.splice(i, 1))
                        set(list)
                      }}
                    />
                  )}
                  <Link label={'Remove stop ' + (i + 1)} onPress={() => set(stops.filter((_, j) => j !== i))} />
                </View>
              </View>
            ),
          )}
          {stops.length < maxStops ? (
            <Link label="Add stop" onPress={() => set([...stops, { address: '' }])} />
          ) : (
            <Text style={styles.small}>Up to {maxStops} intermediate stops</Text>
          )}
          <Field label="Destination" maxLength={300} value={destination} onChangeText={change} />
          <Field label="Driver notes" multiline maxLength={1500} value={notes} onChangeText={write} />
          {edited && <Text style={styles.small}>Route changes require fare review by Dispatch.</Text>}
          <Action label="Review changes" disabled={disabled || invalid || stale} onPress={prepare} />
        </>
      ) : (
        <>
          <Text style={styles.title}>{question}</Text>
          {editing && (
            <>
              {stops.map((s, i) => (
                <Text style={styles.text} key={i}>
                  {i + 1}. {s.address}
                </Text>
              ))}
              <Text style={styles.text}>Destination · {destination || 'Unset'}</Text>
              <Text style={styles.text}>Notes · {notes || 'None'}</Text>
            </>
          )}
          <Problem message={error} />
          <Action
            label={
              uncertain
                ? 'Retry same change'
                : {
                    reject: 'Confirm release',
                    cancel: 'Confirm cancellation',
                    stop: 'Confirm stop',
                    update: 'Save changes',
                  }[kind]
            }
            tone={kind === 'cancel' ? 'danger' : 'primary'}
            disabled={disabled || pending || stale}
            onPress={submit}
          />
          <Action
            label="Go back"
            tone="secondary"
            disabled={pending}
            onPress={editing && !uncertain && !stale ? () => confirm(undefined) : requestClose}
          />
        </>
      )}
    </Sheet>
  )
}
