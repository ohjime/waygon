import { useEffect, useState, useSyncExternalStore } from 'react'
import { AppState, Pressable, Text, View } from 'react-native'
import type { DriverRepository } from '../../core/repositories/driver'
import type { Profile } from '../../core/models/driver'
import type { Notice } from '../../core/models/rides'
import { RideCard } from './RideCard'
import { Action } from '../../core/ui/controls'
import { ShiftControls } from './ShiftControls'
import type { Shift } from './shift'
import { styles } from '../../core/ui/styles'

const noticeLabels: Record<Notice['kind'], string> = {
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
const pageSize = 5

export function Rides({
  shift,
  mock,
  onExpired,
  repository,
  profile,
}: {
  shift: Shift
  mock: boolean
  onExpired: () => void
  repository: DriverRepository
  profile?: Profile
}) {
  const state = useSyncExternalStore(shift.subscribe, shift.snapshot)
  const [available, setAvailable] = useState(false)
  const [limit, setLimit] = useState(pageSize)
  const [discard, setDiscard] = useState('')
  const [recover, ask] = useState(false)
  if (recover && !state.corrupt) ask(false)
  const [message, setMessage] = useState('')
  const [foreground, setForeground] = useState(AppState.currentState !== 'background')

  useEffect(() => {
    if (state.expired) onExpired()
  }, [state.expired, onExpired])

  useEffect(() => {
    const listener = AppState.addEventListener('change', (value) => {
      setForeground(value === 'active')
      if (value === 'active') void shift.refresh()
    })
    return () => listener.remove()
  }, [shift])

  useEffect(() => {
    if (!state.active || !foreground) return
    const interval = setInterval(() => {
      void shift.refresh()
    }, 12_000)
    return () => clearInterval(interval)
  }, [state.active, foreground, shift])

  useEffect(() => {
    if (!message) return
    const timer = setTimeout(() => setMessage(''), 7000)
    return () => clearTimeout(timer)
  }, [message])

  const { active, busy, connected, mine, queue, blocked, notices } = state
  const canView = state.permissions?.viewJobs === true
  const showJobs = available && canView
  const jobs = showJobs ? state.available : mine
  const select = (open: boolean) => {
    setAvailable(open)
    setLimit(pageSize)
  }
  return (
    <View style={styles.section}>
      <View style={styles.hero}>
        <View style={styles.line}>
          <View style={[styles.dot, active && (connected ? styles.connected : styles.waiting)]} />
          <Text style={[styles.head, styles.grow]}>
            {!active ? 'You’re offline' : connected ? 'Online' : 'Not synced'}
          </Text>
          {active && <Action label="Refresh" tone="secondary" onPress={shift.refresh} disabled={busy} />}
        </View>
        {!active ? (
          <>
            <Text style={styles.pale}>Go online to see assigned rides and claim available jobs.</Text>
            <Action
              label={busy ? 'Connecting…' : 'Go online'}
              tone="accent"
              onPress={() => {
                ask(false)
                void shift.start()
              }}
              disabled={busy}
            />
          </>
        ) : (
          <Text style={styles.pale}>
            Edmonton pickup times ·{' '}
            {queue.length
              ? queue.length + ' waiting to sync'
              : busy
                ? 'Syncing…'
                : state.updatedAt
                  ? 'Updated ' +
                    new Date(state.updatedAt).toLocaleTimeString('en-CA', {
                      hour: 'numeric',
                      minute: '2-digit',
                    })
                  : 'Waiting for the first update'}
          </Text>
        )}
      </View>
      {!!state.error && (
        <View style={[styles.notice, styles.warning]}>
          <Text accessibilityRole="alert" style={styles.problem}>
            {state.error}
          </Text>
          {!active && state.corrupt && (
            <>
              {recover && (
                <Text style={styles.text}>
                  This keeps a separate copy on this phone. Unreadable steps won’t be sent. Check with dispatch
                  before continuing.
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
      {active && (
        <>
          <ShiftControls
            shift={shift}
            mock={mock}
            foreground={foreground}
            pending={!!queue.length}
            ending={state.ending}
            onStop={() => {
              select(false)
              setMessage('')
              setDiscard('')
              void shift.stop()
            }}
          />
          {!!message && (
            <Text accessibilityLiveRegion="polite" style={styles.tag}>
              {message}
            </Text>
          )}
          {notices.length > 0 && (
            <View style={styles.notice} accessibilityLiveRegion="polite">
              {notices.map((n) => (
                <Text style={styles.text} key={n.id}>
                  {noticeLabels[n.kind]} · {n.rideId}
                </Text>
              ))}
              <Action tone="secondary" label="Dismiss updates" onPress={shift.dismiss} />
            </View>
          )}
          {blocked.map((entry) => (
            <View style={[styles.notice, styles.warning]} key={entry.id}>
              <Text style={styles.problem} accessibilityRole="alert">
                {entry.id} · {problems[entry.reason]}
              </Text>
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
          <View style={styles.tabs}>
            {(canView ? ['My rides', 'Available'] : ['My rides']).map((label, index) => {
              const selected = showJobs === (index === 1)
              return (
                <Pressable
                  key={label}
                  accessibilityRole="tab"
                  accessibilityState={{ selected }}
                  style={[styles.tab, selected && styles.activeTab]}
                  onPress={() => select(index === 1)}
                >
                  <Text style={[styles.tabText, selected && styles.tabSelected]}>
                    {label} · {index ? state.available.length : mine.length}
                  </Text>
                </Pressable>
              )
            })}
          </View>
          {showJobs && !!state.permissions?.radiusKm && (
            <Text style={styles.small}>
              Jobs within {state.permissions.radiusKm} km require a recent location.
            </Text>
          )}
          {showJobs && !!state.permissions?.windowHours && (
            <Text style={styles.small}>Showing pickups in the next {state.permissions.windowHours} hours.</Text>
          )}
          {!jobs.length && (
            <Text style={styles.small}>
              {!connected
                ? 'Waiting for the latest rides.'
                : showJobs
                  ? 'No open jobs right now.'
                  : 'No assigned rides right now.' + (canView ? ' Check Available for jobs.' : '')}
            </Text>
          )}
          {jobs.slice(0, limit).map(
            (item) =>
              state.driverId &&
              state.permissions && (
                <RideCard
                  p={state.permissions}
                  driverId={state.driverId}
                  expire={onExpired}
                  repository={repository}
                  profile={profile}
                  mock={mock}
                  key={state.driverId + '/' + item.id}
                  item={item}
                  shift={shift}
                  pending={queue.some((p) => p.id === item.id)}
                  needsRefresh={state.needsRefresh.includes(item.id)}
                  blocked={state.corrupt || blocked.some((b) => b.id === item.id && b.reason !== 'retry')}
                  connected={connected}
                  busy={busy}
                  recording={state.recording || state.ending || state.saving === item.id}
                  confirmed={(action) => {
                    if (action === 'claim') {
                      const index = shift.snapshot().mine.findIndex((r) => r.id === item.id)
                      setAvailable(false)
                      setLimit(Math.max(pageSize, index + 1))
                    }
                    setMessage(
                      item.id +
                        ' · ' +
                        {
                          claim: 'Assigned to you',
                          close: 'Billing closed',
                          update: 'Ride updated',
                          reject: 'Ride released',
                          cancel: 'Ride canceled',
                          stop: 'Stop completed',
                        }[action],
                    )
                  }}
                />
              ),
          )}
          {jobs.length > limit && (
            <Action
              label={'Show more · ' + (jobs.length - limit) + ' remaining'}
              tone="secondary"
              onPress={() => setLimit((n) => n + pageSize)}
            />
          )}
        </>
      )}
    </View>
  )
}
