import { useState } from 'react'
import { Text, View } from 'react-native'
import { dial, navigate } from '../../core/clients/actions'
import {
  allowedToClose,
  money,
  telephone,
  type Permissions,
  type Profile,
  type Stop as Place,
} from '../../core/models/driver'
import { pickupLabel } from '../../core/models/pickup'
import { stages, type Job, type Ride, type Stage } from '../../core/models/rides'
import type { DriverRepository } from '../../core/repositories/driver'
import { Action, Link, Problem } from '../../core/ui/controls'
import { styles } from '../../core/ui/styles'
import { Conversation } from './Conversation'
import { Billing } from './Billing'
import { Changes, allowed, labels as edits, type Kind } from './Changes'
import type { Shift } from './shift'

export { pickupLabel }
const labels: Record<Stage, string> = {
  scheduled: 'Scheduled',
  en_route: 'En route',
  arrived: 'Arrived',
  in_progress: 'In progress',
  completed: 'Completed',
}
const actions: Record<Stage, string> = {
  scheduled: 'Mark en route',
  en_route: 'Mark arrived',
  arrived: 'Start trip',
  in_progress: 'Complete trip',
  completed: 'Review billing',
}
function Stop({
  name,
  label,
  destination = false,
  complete = false,
}: {
  name: string
  label: string
  destination?: boolean
  complete?: boolean
}) {
  return (
    <View style={styles.line}>
      <View
        style={[styles.pin, destination && styles.destination, complete && { backgroundColor: '#086c59' }]}
      />
      <View style={styles.grow}>
        <Text style={styles.label}>
          {label}
          {complete ? ' · Done' : ''}
        </Text>
        <Text style={complete ? styles.small : styles.text}>{name}</Text>
      </View>
    </View>
  )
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
  confirmed: (action: 'claim' | 'close' | 'update' | 'cancel' | 'reject' | 'stop') => void
  repository: DriverRepository
  profile?: Profile
  driverId: string
  expire: () => void
  p: Permissions
  mock: boolean
}
type Panel = 'messages' | 'billing' | Kind

function legs(ride: Ride): Place | undefined {
  if (ride.progress === 'scheduled' || ride.progress === 'en_route')
    return { address: ride.pickup, point: ride.pickupPoint, placeId: ride.pickupPlaceId }
  return (
    ride.stops?.[ride.stopsDone] ??
    (ride.destination
      ? { address: ride.destination, point: ride.destinationPoint, placeId: ride.destinationPlaceId }
      : undefined)
  )
}

export function RideCard({
  item,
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
}: Props) {
  const [claim, ask] = useState<{ version: number; key: string }>()
  const confirm = claim?.version === item.version
  const [panel, show] = useState<Panel>()
  const [expanded, expand] = useState(false)
  const [error, warn] = useState('')
  const ride = 'progress' in item ? item : null
  const completed = ride?.progress === 'completed'
  const main = ride
    ? completed
      ? 'Close ' + ride.payment + ' billing'
      : ride.progress === 'scheduled' && !p.markEnRoute
        ? 'Mark arrived'
        : actions[ride.progress]
    : 'Claim job'
  const onlineOnly = recording || blocked || busy || !connected || pending || needsRefresh
  const station = ride && !completed ? legs(ride) : undefined
  const canClose = ride && allowedToClose(ride, p)
  const stops = ride?.stops ?? []
  const left = ride?.progress === 'in_progress' && ride.stopsDone < stops.length
  const close = () => show(undefined)
  if (claim && (!p.acceptJobs || !confirm || ride)) ask(undefined)
  if (panel && (!ride || (panel !== 'messages' && panel !== 'billing' && !allowed(ride, p, panel))))
    show(undefined)
  async function act() {
    if (!ride) {
      if (!confirm) {
        ask({ version: item.version, key: shift.requestId() })
        return
      }
      const saved = await shift.claim(item, claim.key)
      if (saved || shift.snapshot().connected) ask(undefined)
      if (saved && shift.snapshot().mine.some((r) => r.id === item.id)) confirmed('claim')
    } else if (completed) show('billing')
    else await shift.advance(ride)
  }
  function open(action: () => Promise<void>) {
    if (mock) {
      warn('Mock keeps calls and navigation on this screen.')
      return
    }
    warn('')
    action().catch(() => warn('Could not open that app. Check the phone settings.'))
  }
  const current = ride ? stages.indexOf(ride.progress) : 0
  return (
    <View style={styles.card}>
      <View style={styles.line}>
        <Text style={[styles.label, styles.grow]}>{item.id}</Text>
        <Text style={styles.tag}>{ride ? labels[ride.progress] : 'Available'}</Text>
      </View>
      <Text style={styles.title} accessibilityRole="header">
        {pickupLabel(item.pickupAt)}
      </Text>
      {ride && (
        <View style={styles.line} accessible={false}>
          {stages.map((stage, i) =>
            stage === 'en_route' && !p.markEnRoute && ride.progress !== 'en_route' ? null : (
              <View key={stage} style={[styles.step, i <= current && styles.stepDone]} />
            ),
          )}
        </View>
      )}
      <Stop label="Pick-up" name={item.pickup} />
      {stops.map((s, i) => (
        <Stop key={i} name={s.address} label={'Stop ' + (i + 1)} complete={i < (ride?.stopsDone ?? 0)} />
      ))}
      {!!(ride || item.destination) && (
        <Stop label="Drop-off" name={item.destination || 'Check with dispatch'} destination />
      )}
      <Text style={styles.small}>
        {item.service} · {item.passengers} {item.passengers === 1 ? 'passenger' : 'passengers'}
      </Text>
      {ride && (
        <>
          <View style={styles.separator}>
            <Text style={styles.text}>{ride.passenger}</Text>
            {!!ride.phone && (
              <Text style={styles.small} selectable>
                {ride.phone}
                {ride.extension ? ' ext. ' + ride.extension : ''}
              </Text>
            )}
            {!!ride.customerNotes && <Text style={styles.text}>Passenger · {ride.customerNotes}</Text>}
            {!!ride.driverNotes && <Text style={styles.text}>Dispatch · {ride.driverNotes}</Text>}
          </View>
          <View style={styles.line}>
            {station && (
              <Link
                label="Navigate"
                onPress={() => open(() => navigate(station, profile?.preferences.navigation ?? 'system'))}
              />
            )}
            {!!telephone(ride.phone) && !completed && (
              <Link label="Call" onPress={() => open(() => dial(ride.phone))} />
            )}
            <Link
              label={'Messages' + (ride.messages ? ' · ' + ride.messages : '')}
              onPress={() => show('messages')}
              disabled={!connected}
            />
            <Link label={expanded ? 'Less' : 'More'} onPress={() => expand(!expanded)} />
          </View>
          <Problem message={error} />
          {expanded && (
            <View style={styles.options}>
              {!!(ride.distanceMeters || ride.durationMinutes) && (
                <Text style={styles.small}>
                  Booked · {(ride.distanceMeters / 1000).toFixed(1)} km · {ride.durationMinutes} min
                </Text>
              )}
              {!!ride.arrivedAt && (
                <Text style={styles.small}>Arrived · {new Date(ride.arrivedAt).toLocaleTimeString()}</Text>
              )}
              {!!ride.startedAt && (
                <Text style={styles.small}>Started · {new Date(ride.startedAt).toLocaleTimeString()}</Text>
              )}
              {p.viewPricing && p.viewCommission && ride.commission !== undefined && (
                <Text style={styles.small}>Estimated commission · {money(ride.commission)}</Text>
              )}
              {!!profile && !!telephone(profile.companyPhone) && (
                <Link label="Call dispatch" onPress={() => open(() => dial(profile.companyPhone))} />
              )}
              {(['update', 'reject', 'cancel'] as const).map(
                (k) =>
                  allowed(ride, p, k) && (
                    <Action
                      key={k}
                      label={edits[k]}
                      tone="secondary"
                      onPress={() => show(k)}
                      disabled={onlineOnly}
                    />
                  ),
              )}
            </View>
          )}
          {!!ride.charges && p.viewPricing && (
            <View style={[styles.line, styles.separator]}>
              <Text style={[styles.small, styles.grow]}>{ride.payment} · Booked fare</Text>
              <Text style={styles.title}>{money(ride.charges.total)}</Text>
            </View>
          )}
          {(ride.reviewFare || (completed && !canClose)) && (
            <Text style={styles.small}>Dispatch must review and close this fare.</Text>
          )}
          {allowed(ride, p, 'stop') && (
            <Action
              label={'Complete stop ' + (ride.stopsDone + 1)}
              tone="secondary"
              onPress={() => show('stop')}
              disabled={onlineOnly}
            />
          )}
          {panel === 'messages' && (
            <Conversation
              ride={ride}
              driverId={driverId}
              repository={repository}
              expire={expire}
              close={close}
              connected={connected}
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
        </>
      )}
      {needsRefresh && <Problem message="Refresh to verify the latest ride before recording another step." />}
      {pending && !blocked && <Text style={styles.tag}>Saved on this phone · Waiting to sync</Text>}
      {confirm && !ride && p.acceptJobs && (
        <>
          <Text style={styles.text}>Claim this ride? Dispatch will see you as the assigned driver.</Text>
          <Action label="Go back" tone="secondary" onPress={() => ask(undefined)} />
        </>
      )}
      {(ride ? !completed || canClose : p.acceptJobs) && (
        <Action
          label={confirm && !ride ? 'Confirm claim' : main}
          onPress={act}
          disabled={
            !ride || completed
              ? onlineOnly
              : recording || blocked || needsRefresh || !!(left && p.updateDetails)
          }
        />
      )}
      {left && p.updateDetails && (
        <Text style={styles.small}>Finish the remaining stops before completing the trip.</Text>
      )}
    </View>
  )
}
