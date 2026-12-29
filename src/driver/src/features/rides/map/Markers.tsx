import { StyleSheet, View } from 'react-native'
import { Icon } from '../../../core/ui/Navigation'

// The pin's icon is 32 points above its tip. Lift it along a leader when
// the car would cover it, keeping both anchors at their true coordinates.
export function pinLift(carX: number, carY: number) {
  return Math.hypot(carX, carY + 32) < 45 ? Math.ceil(15 - carY) : 0
}

export function TargetPin({ target, lift = 0 }: { target: string; lift?: number }) {
  return (
    <View
      accessible
      accessibilityRole="image"
      accessibilityLabel={target + ' location'}
      style={[s.pin, { height: 54 + lift }]}
      collapsable={false}
    >
      {lift > 0 && <View style={s.leader} />}
      <View style={s.stem} />
      <View style={s.head}>
        <Icon name={target === 'Pickup' ? 'hail' : 'destination'} size={26} color="#ffffff" />
      </View>
    </View>
  )
}

export function DriverPin() {
  return (
    <View
      accessible
      accessibilityRole="image"
      accessibilityLabel="Your location"
      style={s.halo}
      collapsable={false}
    >
      <View style={s.car}>
        <Icon name="car" color="#ffffff" size={21} />
      </View>
    </View>
  )
}

const ring = {
  borderColor: '#fff',
  borderWidth: 3,
  alignItems: 'center',
  justifyContent: 'center',
  boxShadow: '0 2px 6px #00142755',
} as const
const s = StyleSheet.create({
  pin: { width: 46, alignItems: 'center' },
  leader: { position: 'absolute', top: 42, bottom: 0, width: 3, backgroundColor: '#007c64', borderRadius: 2 },
  head: { ...ring, width: 44, height: 44, borderRadius: 22, backgroundColor: '#007c64' },
  stem: {
    position: 'absolute',
    top: 30,
    width: 17,
    height: 17,
    transform: [{ rotate: '45deg' }],
    borderRadius: 2,
    backgroundColor: '#fff',
  },
  halo: {
    width: 54,
    height: 54,
    borderRadius: 27,
    backgroundColor: '#2689ff45',
    alignItems: 'center',
    justifyContent: 'center',
  },
  car: { ...ring, width: 36, height: 36, borderRadius: 18, backgroundColor: '#1766d9' },
})
