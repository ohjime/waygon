import { useEffect, useState } from 'react'
import { Pressable, StyleSheet, Text, View } from 'react-native'
import { pickupLabel } from '../../core/models/pickup'
import type { Job, Notice } from '../../core/models/rides'
import { useTheme } from '../../core/ui/Appearance'
import { Action, Problem } from '../../core/ui/controls'
import { Icon, IconButton } from '../../core/ui/Navigation'
import { useStyles } from '../../core/ui/styles'
import type { Shift, ShiftState } from './shift'

const labels: Record<Notice['kind'], string> = {
  assigned: 'Assigned to you',
  updated: 'Reservation updated',
  removed: 'No longer assigned to you',
  canceled: 'Ride canceled',
}
const problems = {
  clock: 'Check the time on this phone.',
  rejected: 'The server rejected a trip update.',
  conflict: 'The ride changed before your updates arrived.',
  retry: 'Update unconfirmed. Your steps are saved and will retry automatically.',
}

export function Updates({
  shift,
  state,
  message,
  open,
}: {
  shift: Shift
  state: ShiftState
  message: string
  open: (id: string) => void
}) {
  const styles = useStyles()
  const { palette: c } = useTheme()
  const [discard, setDiscard] = useState('')
  const [recover, ask] = useState(false)
  if (recover && !state.corrupt) ask(false)
  const { error, active, connected, notices, busy, blocked, queue } = state
  return (
    <>
      {(!!error || (active && !connected)) && (
        <View style={[styles.notice, styles.warning, s.inset]}>
          <Problem message={error || 'Not synced'} />
          {!active && state.corrupt && (
            <>
              {recover && (
                <Text style={styles.text}>
                  This keeps a separate copy on this phone. Unreadable steps won’t be sent. Check with
                  dispatch before continuing.
                </Text>
              )}
              <Action
                label={recover ? 'Confirm set aside' : 'Set aside unsent steps'}
                tone="secondary"
                disabled={busy}
                onPress={() => {
                  if (!recover) ask(true)
                  else {
                    ask(false)
                    void shift.quarantine()
                  }
                }}
              />
              {recover && <Action label="Keep saved steps" tone="secondary" onPress={() => ask(false)} />}
            </>
          )}
          {active && !connected && (
            <Text style={styles.text}>
              Check for a saved confirmation on each step. Claims and billing need a connection.
            </Text>
          )}
        </View>
      )}
      {!!message && (
        <Text accessibilityLiveRegion="polite" style={[styles.tag, s.inset]}>
          {message}
        </Text>
      )}
      {active && !!queue.length && (
        <Text accessibilityLiveRegion="polite" style={[styles.tag, s.inset]}>
          {queue.length} waiting to sync
        </Text>
      )}
      {active && notices.length > 0 && (
        <View style={[styles.notice, s.inset, s.alert]} accessibilityLiveRegion="polite">
          <Icon name="bell" color={c.primary} size={20} />
          <View style={styles.grow}>
            {notices.map((n) => (
              <Pressable
                key={n.id}
                accessibilityRole={state.mine.some((r) => r.id === n.rideId) ? 'button' : 'text'}
                disabled={!state.mine.some((r) => r.id === n.rideId)}
                style={styles.tap}
                onPress={() => open(n.rideId)}
              >
                <Text style={[styles.text, { fontWeight: '600', fontSize: 14 }]}>
                  {labels[n.kind]} · {n.rideId}
                </Text>
              </Pressable>
            ))}
          </View>
          <IconButton
            name="close"
            label="Dismiss updates"
            size={17}
            color={c.primary}
            onPress={shift.dismiss}
          />
        </View>
      )}
      {active &&
        blocked.map((entry) => (
          <View style={[styles.notice, styles.warning, s.inset]} key={entry.id}>
            <Problem message={entry.id + ' · ' + problems[entry.reason]} />
            {entry.reason !== 'retry' && (
              <>
                <Text style={styles.text}>Check with dispatch before discarding the unsent steps.</Text>
                {discard === entry.id && (
                  <Action tone="secondary" label="Keep updates" onPress={() => setDiscard('')} />
                )}
                <Action
                  tone="secondary"
                  label={discard === entry.id ? 'Confirm discard' : 'Discard unsent steps'}
                  disabled={busy}
                  onPress={() => {
                    if (discard !== entry.id) setDiscard(entry.id)
                    else {
                      setDiscard('')
                      void shift.discard(entry.id)
                    }
                  }}
                />
              </>
            )}
          </View>
        ))}
    </>
  )
}

const s = StyleSheet.create({
  inset: { marginHorizontal: 14, marginTop: 12 },
  alert: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingLeft: 14,
    paddingRight: 0,
    paddingVertical: 3,
    gap: 8,
  },
})

// Foreground discoveries stay in the app. They are not dispatch receipts
// and must never turn into an OS notification or a server write.
export function Openings({ jobs, open }: { jobs: Job[]; open: (id: string) => void }) {
  const { palette: c } = useTheme()
  const styles = useStyles()
  const [previous, remember] = useState(jobs)
  const [id, announce] = useState<string>()
  if (jobs !== previous) {
    const seen = new Set(previous.map((job) => job.id))
    const fresh = jobs.find((job) => !seen.has(job.id))
    remember(jobs)
    if (fresh) announce(fresh.id)
    else if (id && !jobs.some((job) => job.id === id)) announce(undefined)
  }
  useEffect(() => {
    if (!id) return
    const timer = setTimeout(() => announce(undefined), 10000)
    return () => clearTimeout(timer)
  }, [id])
  const job = jobs.find((j) => j.id === id)
  if (!job) return null
  return (
    <View style={[styles.notice, s.inset, s.alert]} accessibilityLiveRegion="polite">
      <Icon name="calendar" size={20} color={c.primary} />
      <Pressable
        accessibilityRole="button"
        style={[styles.tap, styles.grow]}
        onPress={() => {
          open(job.id)
          announce(undefined)
        }}
      >
        <Text style={styles.tag}>New ride available</Text>
        <Text style={styles.small}>{pickupLabel(job.pickupAt)}</Text>
      </Pressable>
      <IconButton name="close" size={17} label="Dismiss available ride" onPress={() => announce(undefined)} />
    </View>
  )
}
