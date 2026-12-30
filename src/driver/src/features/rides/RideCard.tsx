import { useState } from 'react'
import { ScrollView, StyleSheet, Text, View, useWindowDimensions } from 'react-native'
import { dial, navigate, viewGooglePin } from '../../core/clients/actions'
import {
  allowedToClose,
  telephone,
  type Permissions,
  type Point,
  type Profile,
} from '../../core/models/driver'
import { locationLabel, type Job, type Ride, type RideTarget, type Stage } from '../../core/models/rides'
import type { DriverRepository } from '../../core/repositories/driver'
import { useTheme } from '../../core/ui/Appearance'
import { Action, Link, Problem, Sheet } from '../../core/ui/controls'
import { Header, Page } from '../../core/ui/Navigation'
import { useStyles } from '../../core/ui/styles'
import { Conversation } from './Conversation'
import { Billing } from './Billing'
import { Changes, allowed, type Kind } from './Changes'
import { RideActions } from './RideActions'
import { RideDrawer } from './RideDrawer'
import { stages } from './RideBoard'
import type { MapPosition } from './map/usePosition'
import { TripMap } from './map/TripMap'
import { TripInfo } from './TripInfo'
import { SwipeAction } from './SwipeAction'
import type { Shift } from './shift'

const steps: Record<Exclude<Stage, 'completed'>, string> = {
  scheduled: 'Mark en route',
  en_route: 'Mark arrived',
  arrived: 'Start trip',
  in_progress: 'Complete trip',
}

type Props = {
  item: Job | Ride
  shift: Shift
  blocked: boolean
  needsRefresh: boolean
  pending: boolean
  connected: boolean
  busy: boolean
  recording: boolean
  error: string
  back: () => void
  confirmed: (action: 'claim' | 'close' | Kind) => void
  repository: DriverRepository
  profile?: Profile
  driverId: string
  expire: () => void
  p: Permissions
  mock: boolean
  position: MapPosition
  leg?: RideTarget
  nativePoint?: Point
}
type Panel = 'messages' | 'billing' | Kind

function OpenJob({ item, shift, confirmed, p, back, busy, connected, error, recording }: Props) {
  const styles = useStyles()
  const { palette: c } = useTheme()
  const [claim, ask] = useState<{ version: number; key: string }>()
  const valid = claim && claim.version === item.version && p.acceptJobs
  if (claim && !valid) ask(undefined)
  async function accept() {
    if (!valid || !claim) return
    const saved = await shift.claim(item, claim.key)
    if (saved || shift.snapshot().connected) ask(undefined)
    if (saved && shift.snapshot().mine.some((r) => r.id === item.id)) confirmed('claim')
  }
  return (
    <Page close={back} busy={recording}>
      <Header title="Available ride" back={back} busy={recording} />
      <ScrollView style={{ backgroundColor: c.field }}>
        <TripInfo item={item} p={p} />
      </ScrollView>
      <View style={[s.footer, { backgroundColor: c.field }]}>
        <Problem message={error} />
        {!connected && <Link label="Reconnect" onPress={shift.refresh} disabled={busy} />}
        {p.acceptJobs && (
          <Action
            label="Claim job"
            disabled={!connected || busy || recording}
            onPress={() => ask({ version: item.version, key: shift.requestId() })}
          />
        )}
      </View>
      {valid && (
        <Sheet title="Claim this ride?" onClose={() => ask(undefined)} busy={recording}>
          <Text style={styles.title}>{locationLabel(item.pickup, 'Pickup')}</Text>
          <Text style={styles.text}>Dispatch will see you as the assigned driver.</Text>
          <Problem message={error} />
          {!connected && (
            <Action label="Reconnect" tone="secondary" onPress={shift.refresh} disabled={busy} />
          )}
          <Action label="Confirm claim" disabled={!connected || busy || recording} onPress={accept} />
          <Action label="Go back" tone="secondary" disabled={recording} onPress={() => ask(undefined)} />
        </Sheet>
      )}
    </Page>
  )
}

export function RideCard(props: Props) {
  if (!('progress' in props.item)) return <OpenJob {...props} />
  return props.leg ? <Assigned {...props} ride={props.item} leg={props.leg} /> : null
}

function Assigned({
  ride,
  shift,
  blocked,
  needsRefresh,
  pending,
  connected,
  busy,
  recording,
  confirmed,
  p,
  repository,
  profile,
  driverId,
  expire,
  mock,
  back,
  error,
  position,
  leg: target,
  nativePoint,
}: Props & { ride: Ride; leg: RideTarget }) {
  const styles = useStyles()
  const { palette: c } = useTheme()
  const { height } = useWindowDimensions()
  const [panel, show] = useState<Panel>()
  const [warning, warn] = useState('')
  const completed = ride.progress === 'completed'
  const onlineOnly = recording || blocked || busy || !connected || pending || needsRefresh
  const canClose = allowedToClose(ride, p)
  const stop = allowed(ride, p, 'stop')
  const close = () => show(undefined)
  if (panel && panel !== 'messages' && panel !== 'billing' && !allowed(ride, p, panel)) show(undefined)
  function open(action: () => Promise<void>) {
    if (mock) {
      warn('Mock keeps calls and navigation on this screen.')
      return
    }
    warn('')
    action().catch(() => warn('Could not open that app. Check the phone settings.'))
  }
  const directions = () => {
    const station = target.station
    if (station) open(() => navigate(station, profile?.preferences.navigation ?? 'system'))
  }
  const goTo = () => {
    const station = target.station
    if (!station) return
    // A linked stop may also carry an older independent coordinate. Start
    // route follows the selected place just like View pin, even in that case.
    const { address, placeId } = station
    open(() => navigate(placeId ? { address, placeId } : station, 'google'))
  }
  const viewPin = () => {
    const station = target.station
    if (station?.placeId) open(() => viewGooglePin(station))
  }
  const dispatchPhone = profile?.companyPhone
  const label =
    ride.progress === 'completed'
      ? ''
      : ride.progress === 'scheduled' && !p.markEnRoute
        ? 'Mark arrived'
        : steps[ride.progress]
  const info = (
    <TripInfo
      item={ride}
      p={p}
      target={target.target}
      navigate={target.station ? directions : undefined}
      edit={!onlineOnly && allowed(ride, p, 'update') ? () => show('update') : undefined}
    />
  )
  return (
    <Page close={back}>
      <Header
        title={stages[ride.progress]}
        back={back}
        right={
          <RideActions
            ride={ride}
            p={p}
            disabled={onlineOnly}
            edit={show}
            refresh={shift.refresh}
            call={
              dispatchPhone && telephone(dispatchPhone) ? () => open(() => dial(dispatchPhone)) : undefined
            }
          />
        }
      />
      <RideDrawer
        ride={ride}
        connected={connected}
        messages={() => show('messages')}
        call={!completed && telephone(ride.phone) ? () => open(() => dial(ride.phone)) : undefined}
        nativeMap={!!nativePoint}
        background={(partial) => (
          <TripMap
            position={position}
            ride={ride}
            {...target}
            nativePoint={nativePoint}
            partial={partial}
            navigate={goTo}
            viewPin={viewPin}
          />
        )}
      >
        {info}
      </RideDrawer>
      <View style={[s.footer, { backgroundColor: c.field }]}>
        {(!!warning || !!error || blocked || needsRefresh || !connected) && (
          <ScrollView style={{ maxHeight: Math.max(60, height / 5) }}>
            <View style={styles.line}>
              <View style={styles.grow}>
                <Problem message={error || (!connected ? 'Not synced' : '')} />
                {blocked && <Problem message="Open My Rides to review the unsent steps." />}
                {needsRefresh && (
                  <Problem message="Refresh to verify the latest ride before recording another step." />
                )}
                {!!warning && <Text style={styles.small}>{warning}</Text>}
              </View>
              {warning ? (
                <Link label="Dismiss" onPress={() => warn('')} />
              ) : (
                <Link label="Refresh" onPress={shift.refresh} disabled={busy} />
              )}
            </View>
          </ScrollView>
        )}
        {pending && !blocked && (
          <Text accessibilityLiveRegion="polite" style={styles.tag}>
            Saved on this phone · Waiting to sync
          </Text>
        )}
        {(ride.reviewFare || (completed && !canClose)) && (
          <Text style={styles.small}>Dispatch must review and close this fare.</Text>
        )}
        {stop ? (
          <Action
            label={'Complete stop ' + (ride.stopsDone + 1)}
            onPress={() => show('stop')}
            disabled={onlineOnly}
          />
        ) : completed ? (
          canClose && (
            <Action
              label={'Close ' + ride.payment + ' billing'}
              onPress={() => show('billing')}
              disabled={onlineOnly}
            />
          )
        ) : (
          <SwipeAction
            key={ride.version + label}
            label={label}
            submit={() => shift.advance(ride)}
            disabled={recording || blocked || needsRefresh}
          />
        )}
      </View>
      {panel === 'messages' && (
        <Conversation
          ride={ride}
          driverId={driverId}
          repository={repository}
          expire={expire}
          close={close}
          connected={connected}
          dispatchPhone={mock ? undefined : dispatchPhone}
        />
      )}
      {panel === 'billing' && (
        <Billing
          ride={ride}
          p={p}
          shift={shift}
          disabled={onlineOnly}
          connected={connected}
          close={close}
          done={() => {
            close()
            confirmed('close')
          }}
        />
      )}
      {panel && panel !== 'billing' && panel !== 'messages' && allowed(ride, p, panel) && (
        <Changes
          ride={ride}
          shift={shift}
          kind={panel}
          disabled={onlineOnly}
          connected={connected}
          close={close}
          done={() => {
            close()
            confirmed(panel)
          }}
        />
      )}
    </Page>
  )
}

const s = StyleSheet.create({
  footer: { gap: 6, paddingVertical: 12, paddingHorizontal: 15 },
})
