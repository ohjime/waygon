import type { ComponentType } from 'react'
import NativeSegments, { type SegmentedControlProps } from '@react-native-segmented-control/segmented-control'
import { Platform, Pressable, StyleSheet, Text, View, useWindowDimensions } from 'react-native'
import { countdown, edmontonTime, pickupDay, pickupTime } from '../../core/models/pickup'
import { locationLabel, type Job, type Ride, type Stage } from '../../core/models/rides'
import { useTheme } from '../../core/ui/Appearance'
import { Avatar, Icon } from '../../core/ui/Navigation'
import type { ShiftState } from './shift'

// The package's legacy NativeMethods constructor drops the React 19 JSX props.
const SegmentedControl = NativeSegments as unknown as ComponentType<SegmentedControlProps>

export const stages: Record<Stage, string> = {
  scheduled: 'Scheduled',
  en_route: 'En route',
  arrived: 'Arrived',
  in_progress: 'In progress',
  completed: 'Completed',
}
const tabs = ['My Rides', 'Available', 'Future'] as const
export type Tab = (typeof tabs)[number]

export function sections(state: ShiftState, tab: Tab, now: number) {
  const today = edmontonTime(now).date
  const groups = new Map<string, (Job | Ride)[]>()
  if (tab !== 'My Rides' && !state.permissions?.viewJobs) return []
  for (const item of tab === 'My Rides' ? state.mine : state.available) {
    const day = item.pickupAt.slice(0, 10)
    if (tab !== 'My Rides' && day > today !== (tab === 'Future')) continue
    const rides = groups.get(day)
    if (rides) rides.push(item)
    else groups.set(day, [item])
  }
  return Array.from(groups.keys())
    .sort()
    .map((key) => ({
      key,
      title: pickupDay(key, key.slice(0, 4) !== today.slice(0, 4)),
      data: groups.get(key)!.sort((a, b) => Date.parse(a.pickupAt) - Date.parse(b.pickupAt)),
    }))
}

export function RideTabs({
  tab,
  change,
  canView,
}: {
  tab: Tab
  change: (tab: Tab) => void
  canView: boolean
}) {
  const { dark, palette: c } = useTheme()
  const { fontScale, width } = useWindowDimensions()
  if (!canView)
    return (
      <Text accessibilityRole="header" style={[s.heading, { color: c.navy, margin: 16, marginTop: 4 }]}>
        My Rides
      </Text>
    )
  return (
    <View style={s.tabBar}>
      {Platform.OS === 'ios' && fontScale <= 1.2 && width / fontScale >= 315 ? (
        <SegmentedControl
          values={[...tabs]}
          appearance={dark ? 'dark' : 'light'}
          selectedIndex={tabs.indexOf(tab)}
          tintColor={c.primary}
          backgroundColor={c.soft}
          fontStyle={{ color: c.muted, fontSize: 14 * fontScale, fontWeight: '600' }}
          activeFontStyle={{ color: c.onPrimary, fontSize: 14 * fontScale, fontWeight: '600' }}
          style={{ height: 42 }}
          onChange={(event) => change(tabs[event.nativeEvent.selectedSegmentIndex])}
        />
      ) : (
        <View accessibilityRole="tablist" style={[s.tabs, { backgroundColor: c.soft }]}>
          {tabs.map((title) => {
            const active = title === tab
            return (
              <Pressable
                key={title}
                accessibilityRole="tab"
                accessibilityState={{ selected: active }}
                onPress={() => change(title)}
                android_ripple={{ color: c.line }}
                style={[s.tab, active && { backgroundColor: c.primary }]}
              >
                <Text
                  maxFontSizeMultiplier={1.5}
                  style={[s.tabText, { color: active ? c.onPrimary : c.muted }]}
                >
                  {title}
                </Text>
              </Pressable>
            )
          })}
        </View>
      )}
    </View>
  )
}

export function Day({ title, count }: { title: string; count: number }) {
  const { palette: c } = useTheme()
  return (
    <View style={[s.day, { backgroundColor: c.paper }]}>
      <Text style={[s.date, { color: c.navy }]}>{title}</Text>
      <Text style={[s.count, { color: c.muted }]}>
        {count} {count === 1 ? 'RIDE' : 'RIDES'}
      </Text>
    </View>
  )
}

export function RideRow({
  item,
  now,
  open,
  pending,
}: {
  item: Job | Ride
  now: number
  open: () => void
  pending: boolean
}) {
  const { palette: c } = useTheme()
  const { fontScale, width } = useWindowDimensions()
  const narrow = width / fontScale < 250
  const ride = 'progress' in item ? item : undefined
  const hasDestination = !!(ride || item.destination)
  const pickup = locationLabel(item.pickup, 'Pickup')
  const destination = item.destination && locationLabel(item.destination, 'Drop-off')
  const status = pending
    ? 'Saved'
    : ride && ride.progress !== 'scheduled'
      ? stages[ride.progress]
      : countdown(item.pickupAt, now)
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={[
        pickupTime(item.pickupAt),
        status,
        pickup,
        destination,
        ride?.passenger ?? item.service,
      ]
        .filter(Boolean)
        .join(', ')}
      onPress={open}
      android_ripple={{ color: c.soft }}
      style={({ pressed }) => [
        s.row,
        { backgroundColor: pressed ? c.soft : c.field, borderColor: c.line },
        narrow && s.stack,
      ]}
    >
      <View style={narrow ? s.across : [s.when, { width: Math.round(85 * Math.min(1.55, fontScale)) }]}>
        <Text style={[s.time, { color: c.navy }]}>{pickupTime(item.pickupAt)}</Text>
        <View style={[s.chip, { backgroundColor: status === 'Past due' ? c.caution : c.tint }]}>
          <Text style={[s.relative, { color: status === 'Past due' ? c.warning : c.primary }]}>{status}</Text>
        </View>
      </View>
      <View style={[s.route, !narrow && { flex: 1 }]}>
        <View style={s.waypoints}>
          <View style={s.rail}>
            {hasDestination && (
              <View
                style={[s.line, { backgroundColor: c.border, top: 11 * fontScale, bottom: 11 * fontScale }]}
              />
            )}
            <View
              style={[
                s.origin,
                { backgroundColor: c.field, borderColor: c.primary, top: 11 * fontScale - 5 },
              ]}
            />
            {hasDestination ? (
              <View style={[s.end, { backgroundColor: c.muted, bottom: 11 * fontScale - 3 }]} />
            ) : (
              <View style={{ position: 'absolute', bottom: 11 * fontScale - 8 }}>
                <Icon name="car" size={16} color={c.muted} />
              </View>
            )}
          </View>
          <View style={{ flex: 1, gap: 4 }}>
            <Text numberOfLines={1} style={[s.address, { fontWeight: '700', color: c.navy }]}>
              {pickup}
            </Text>
            <Text numberOfLines={1} style={[s.address, { color: hasDestination ? c.navy : c.muted }]}>
              {destination || (ride ? 'Check with Dispatch' : item.service)}
            </Text>
          </View>
        </View>
        <View style={s.across}>
          {ride ? (
            <Avatar name={ride.passenger} size={21} />
          ) : (
            <Icon name="people" size={17} color={c.muted} />
          )}
          <Text numberOfLines={1} style={[s.passenger, { color: c.muted }]}>
            {ride
              ? ride.passenger
              : (item.destination ? item.service + ' · ' : '') +
                item.passengers +
                (item.passengers === 1 ? ' passenger' : ' passengers')}
          </Text>
          {!!ride?.messages && <Icon name="messages" size={15} color={c.primary} />}
        </View>
      </View>
      {!narrow && <Icon name="next" size={16} color={c.subtle} />}
    </Pressable>
  )
}

export function Empty({ state, tab }: { state: ShiftState; tab: Tab }) {
  const { palette: c } = useTheme()
  const [title, detail] = !state.active
    ? ['You’re offline', 'Go online to see your assigned rides and open jobs.']
    : !state.connected
      ? ['Waiting for rides', 'Refresh when you have a signal.']
      : tab === 'My Rides'
        ? [
            'Ready to drive',
            state.permissions?.viewJobs
              ? 'Check Available or Future to pick up a ride.'
              : 'New assignments from Dispatch will appear here.',
          ]
        : tab === 'Future'
          ? ['No future rides', 'Open jobs for tomorrow and later will appear here.']
          : ['No rides available', 'New openings for today will appear here.']
  return (
    <View style={s.empty}>
      <View style={[s.emptySymbol, { backgroundColor: c.tint }]}>
        <Icon name={tab === 'Future' ? 'calendar' : 'route'} color={c.primary} size={40} />
      </View>
      <Text accessibilityRole="header" style={[s.heading, { color: c.navy }]}>
        {title}
      </Text>
      <Text style={[s.hint, { color: c.muted }]}>{detail}</Text>
    </View>
  )
}

const s = StyleSheet.create({
  tabBar: { marginHorizontal: 14, marginTop: 2, marginBottom: 12 },
  tabs: { flexDirection: 'row', borderRadius: 25, padding: 3 },
  tab: {
    flex: 1,
    borderRadius: 23,
    minHeight: 42,
    paddingVertical: 7,
    paddingHorizontal: 2,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  tabText: { textAlign: 'center', fontWeight: '600', fontSize: 14, letterSpacing: -0.15 },
  day: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    alignItems: 'center',
    paddingHorizontal: 17,
    paddingVertical: 11,
    gap: 6,
  },
  date: { fontSize: 14, fontWeight: '700' },
  count: { fontSize: 12, fontWeight: '600', letterSpacing: 0.5 },
  row: {
    paddingVertical: 16,
    paddingLeft: 16,
    paddingRight: 11,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  stack: { flexDirection: 'column', alignItems: 'stretch' },
  when: { alignSelf: 'flex-start', alignItems: 'flex-start', gap: 8 },
  time: {
    fontSize: 16,
    lineHeight: 22,
    fontWeight: '700',
    letterSpacing: -0.35,
    fontVariant: ['tabular-nums'],
  },
  chip: { borderRadius: 10, paddingHorizontal: 8, paddingVertical: 3 },
  relative: { fontSize: 12, fontWeight: '600' },
  route: { gap: 9 },
  waypoints: { flexDirection: 'row', gap: 6 },
  rail: { width: 16, alignItems: 'center' },
  origin: { position: 'absolute', width: 10, height: 10, borderRadius: 5, borderWidth: 2.5 },
  line: { position: 'absolute', width: 1.5 },
  end: { position: 'absolute', width: 7, height: 7, borderRadius: 2 },
  address: { fontSize: 16, lineHeight: 22, letterSpacing: -0.2 },
  across: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 7 },
  passenger: { fontSize: 14, flexShrink: 1 },
  empty: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 32,
    paddingTop: 52,
    paddingBottom: 85,
    gap: 8,
    flex: 1,
  },
  emptySymbol: {
    borderRadius: 22,
    width: 76,
    height: 76,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 9,
  },
  heading: { fontSize: 21, letterSpacing: -0.5, fontWeight: '700', textAlign: 'center' },
  hint: { maxWidth: 265, fontSize: 15, lineHeight: 22, textAlign: 'center' },
})
