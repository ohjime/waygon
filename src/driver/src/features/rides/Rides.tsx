import { useEffect, useState, useSyncExternalStore, type ReactNode } from 'react'
import Constants from 'expo-constants'
import { AppState, Platform, RefreshControl, SectionList, StyleSheet, Text, View } from 'react-native'
import type { DriverRepository } from '../../core/repositories/driver'
import type { Profile } from '../../core/models/driver'
import { useTheme } from '../../core/ui/Appearance'
import { useStyles } from '../../core/ui/styles'
import { RideCard } from './RideCard'
import { Day, Empty, RideRow, RideTabs, sections, type Tab } from './RideBoard'
import { ShiftControls } from './ShiftControls'
import { Openings, Updates } from './Updates'
import type { Shift } from './shift'
import { nextStop } from '../../core/models/rides'
import { usePosition } from './map/usePosition'

type Props = {
  shift: Shift
  mock: boolean
  onExpired: () => void
  repository: DriverRepository
  profile?: Profile
  settings: () => void
  updates?: ReactNode
}
type Selection = { id: string; assigned: boolean }

export function Rides({ shift, mock, onExpired, repository, profile, settings, updates }: Props) {
  const state = useSyncExternalStore(shift.subscribe, shift.snapshot)
  const styles = useStyles()
  const { palette: c } = useTheme()
  const [tab, select] = useState<Tab>('My Rides')
  const [selected, view] = useState<Selection>()
  const [message, setMessage] = useState('')
  const [refreshing, spin] = useState(false)
  const [foreground, setForeground] = useState(AppState.currentState !== 'background')

  useEffect(() => {
    if (state.expired) onExpired()
  }, [state.expired, onExpired])

  useEffect(() => {
    const listener = AppState.addEventListener('change', (value) => {
      setForeground(value === 'active')
      if (value === 'active') {
        shift.expirePlaces()
        void shift.refresh()
      }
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

  const { active, busy, connected, queue, blocked, permissions: p, driverId } = state
  const canView = !!p?.viewJobs
  if (!canView && tab !== 'My Rides') select('My Rides')
  // Resolve by ID on every refresh. Never retain a passenger snapshot when
  // Dispatch withdraws an assignment or changes the driver's permissions.
  const assigned = selected?.assigned ? state.mine.find((r) => r.id === selected.id) : undefined
  const item = selected?.assigned
    ? assigned
    : selected && canView
      ? state.available.find((r) => r.id === selected.id)
      : undefined
  if (selected && !item && state.saving !== selected.id) view(undefined)
  const target = assigned && nextStop(assigned)
  // Expo Go on Android supplies its own Google SDK. Never send a Places
  // coordinate to the independent grid, Apple Maps or an unconfigured build.
  const google =
    !mock &&
    Platform.OS === 'android' &&
    (Constants.executionEnvironment === 'storeClient' ||
      Constants.expoConfig?.extra?.waygonMaps?.android === true)
  const nativePoint = google && target ? (target.googlePoint ?? target.previewPoint) : undefined
  const location = usePosition(
    shift,
    active && !state.ending,
    foreground,
    !!(nativePoint || target?.previewPoint),
  )
  const now = state.updatedAt ?? 0
  const current = canView ? tab : 'My Rides'

  return (
    <View style={styles.grow}>
      <View
        style={{
          backgroundColor: c.field,
          borderBottomColor: c.line,
          borderBottomWidth: StyleSheet.hairlineWidth,
        }}
      >
        <ShiftControls
          shift={shift}
          state={state}
          mock={mock}
          location={location}
          settings={settings}
          onStop={() => {
            select('My Rides')
            setMessage('')
            void shift.stop()
          }}
        />
        {active && <RideTabs tab={current} change={select} canView={canView} />}
      </View>
      {canView && connected && (
        <Openings jobs={state.available} open={(id) => view({ id, assigned: false })} />
      )}
      <SectionList
        key={current}
        style={styles.grow}
        contentContainerStyle={{ flexGrow: 1 }}
        sections={sections(state, current, now)}
        keyExtractor={(ride) => ride.id}
        stickySectionHeadersEnabled
        refreshControl={
          active ? (
            <RefreshControl
              refreshing={refreshing}
              tintColor={c.primary}
              colors={[c.primary]}
              progressBackgroundColor={c.field}
              onRefresh={async () => {
                spin(true)
                try {
                  await shift.refresh()
                } finally {
                  spin(false)
                }
              }}
            />
          ) : undefined
        }
        ListHeaderComponent={
          <>
            {updates}
            <Updates
              shift={shift}
              state={state}
              message={message}
              open={(id) => view({ id, assigned: true })}
            />
            {current !== 'My Rides' && p && (p.radiusKm > 0 || p.windowHours > 0) && (
              <View style={{ paddingHorizontal: 16, paddingTop: 10 }}>
                {!!p.radiusKm && (
                  <Text style={styles.small}>Jobs within {p.radiusKm} km require a recent location.</Text>
                )}
                {!!p.windowHours && (
                  <Text style={styles.small}>Showing pickups in the next {p.windowHours} hours.</Text>
                )}
              </View>
            )}
          </>
        }
        ListEmptyComponent={<Empty state={state} tab={current} />}
        renderSectionHeader={({ section }) => <Day title={section.title} count={section.data.length} />}
        renderItem={({ item }) => (
          <RideRow
            item={item}
            now={now}
            pending={queue.some((step) => step.id === item.id)}
            open={() => view({ id: item.id, assigned: 'progress' in item })}
          />
        )}
      />
      {item && p && driverId && (
        <RideCard
          p={p}
          position={location.position}
          leg={target}
          nativePoint={nativePoint}
          driverId={driverId}
          expire={onExpired}
          repository={repository}
          profile={profile}
          mock={mock}
          key={driverId + '/' + item.id}
          item={item}
          shift={shift}
          pending={queue.some((step) => step.id === item.id)}
          needsRefresh={state.needsRefresh.includes(item.id)}
          blocked={state.corrupt || blocked.some((b) => b.id === item.id && b.reason !== 'retry')}
          connected={connected}
          busy={busy}
          error={state.error}
          recording={state.recording || state.ending || state.saving === item.id}
          back={() => view(undefined)}
          confirmed={(action) => {
            if (action === 'claim') {
              select('My Rides')
              view({ id: item.id, assigned: true })
            } else if (action === 'close' || action === 'reject' || action === 'cancel') {
              view(undefined)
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
      )}
    </View>
  )
}
