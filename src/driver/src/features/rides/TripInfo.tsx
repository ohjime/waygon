import { Pressable, StyleSheet, Text, View } from 'react-native'
import { money, type Permissions } from '../../core/models/driver'
import { pickupLabel } from '../../core/models/pickup'
import { locationLabel, type Job, type Ride } from '../../core/models/rides'
import { useTheme } from '../../core/ui/Appearance'
import { Icon, type SymbolName } from '../../core/ui/Navigation'
import { useStyles } from '../../core/ui/styles'

function Info({
  icon,
  title,
  detail,
  press,
  label,
}: {
  icon: SymbolName
  title: string
  detail: string
  press?: () => void
  label?: string
}) {
  const { palette: c } = useTheme()
  const styles = useStyles()
  return (
    <Pressable
      onPress={press}
      disabled={!press}
      accessibilityLabel={press ? label : undefined}
      accessibilityValue={press && label ? { text: detail } : undefined}
      accessibilityRole={press ? 'button' : undefined}
      accessible={!!press}
      android_ripple={press ? { color: c.soft } : undefined}
      style={s.row}
    >
      <View style={[s.tile, { backgroundColor: c.soft }]}>
        <Icon name={icon} size={19} color={c.muted} />
      </View>
      <View style={[s.value, { borderColor: c.line }]}>
        <View style={[styles.grow, { gap: 3 }]}>
          <Text style={styles.label}>{title}</Text>
          <Text
            selectable={!press}
            style={[styles.text, { fontWeight: '500', color: press ? c.primary : c.navy }]}
          >
            {detail}
          </Text>
        </View>
        {!!press && <Icon name={icon === 'notes' ? 'next' : 'directions'} size={19} color={c.primary} />}
      </View>
    </Pressable>
  )
}

export function TripInfo({
  item,
  p,
  edit,
  navigate,
  target,
}: {
  item: Job | Ride
  p: Permissions
  edit?: () => void
  navigate?: () => void
  target?: string
}) {
  const ride = 'progress' in item ? item : undefined
  return (
    <>
      <Info icon="calendar" title="Pickup time · Edmonton" detail={pickupLabel(item.pickupAt)} />
      <Info
        icon="pin"
        title="Pickup"
        detail={locationLabel(item.pickup, 'Pickup')}
        press={target === 'Pickup' ? navigate : undefined}
      />
      {ride?.stops?.map((stop, n) => {
        const name = 'Stop ' + (n + 1)
        return (
          <Info
            key={n}
            icon="pin"
            title={name + (n < ride.stopsDone ? ' · Done' : '')}
            detail={locationLabel(stop.address, name)}
            press={target === name ? navigate : undefined}
          />
        )
      })}
      {!!(ride || item.destination) && (
        <Info
          icon="destination"
          title="Drop-off"
          detail={item.destination ? locationLabel(item.destination, 'Drop-off') : 'Check with Dispatch'}
          press={target === 'Drop-off' ? navigate : undefined}
        />
      )}
      {ride?.importedDestinationHint && !ride.destinationPoint && !ride.destinationPlaceId && (
        <Info icon="pin" title="Approximate drop-off" detail="Based on an earlier imported pickup. Confirm the entrance." />
      )}
      <Info icon="car" title="Service" detail={item.service} />
      <Info icon="people" title="Passengers" detail={String(item.passengers)} />
      {!!ride && ride.distanceMeters > 0 && (
        <Info
          icon="route"
          title="Estimated distance"
          detail={(ride.distanceMeters / 1000).toFixed(1) + ' km'}
        />
      )}
      {!!ride && ride.durationMinutes > 0 && (
        <Info icon="clock" title="Estimated duration" detail={ride.durationMinutes + ' min'} />
      )}
      {!!ride && !!ride.destination && !ride.distanceMeters && !ride.durationMinutes && (
        <Info icon="route" title="Travel estimate" detail="No saved distance or duration" />
      )}
      <Info icon="number" title="Reservation number" detail={item.id} />
      {ride && (
        <>
          {!!ride.phone && (
            <Info
              icon="phone"
              title={'Rider · ' + ride.passenger}
              detail={ride.phone + (ride.extension ? ' ext. ' + ride.extension : '')}
            />
          )}
          {!!ride.customerNotes && <Info icon="notes" title="Passenger notes" detail={ride.customerNotes} />}
          {!!(ride.driverNotes || edit) && (
            <Info
              icon="notes"
              title="Driver notes"
              detail={ride.driverNotes || 'Add a note'}
              press={edit}
              label="Edit driver notes"
            />
          )}
          {p.viewPricing && !!ride.charges && (
            <Info icon="price" title={ride.payment + ' · Booked fare'} detail={money(ride.charges.total)} />
          )}
          {p.viewPricing && p.viewCommission && ride.commission !== undefined && (
            <Info icon="price" title="Estimated commission" detail={money(ride.commission)} />
          )}
          {!!ride.arrivedAt && (
            <Info icon="clock" title="Arrived" detail={new Date(ride.arrivedAt).toLocaleTimeString()} />
          )}
          {!!ride.startedAt && (
            <Info icon="clock" title="Started" detail={new Date(ride.startedAt).toLocaleTimeString()} />
          )}
        </>
      )}
    </>
  )
}

const s = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', paddingLeft: 17, gap: 15 },
  tile: { width: 36, height: 36, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  value: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingRight: 17,
    paddingVertical: 13,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
})
