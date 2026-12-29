import { View } from 'react-native'
import Svg, { Circle, G, Path, Rect, Text } from 'react-native-svg'
import type { Stage } from '../../../core/models/rides'

export const pinHeight = 64
type Location = { x: number; y: number }

// When a car approaches from above, keep the name clear of it by turning
// the marker over. Both orientations end on the same geographic point.
export function pinUp(dx: number, dy: number) {
  return Math.abs(dx) < 42 && dy < 0 && dy > -(pinHeight + 21)
}

export function LocationPin({ x, y, up, target }: Location & { up: boolean; target: string }) {
  const color = '#006853'
  const width = target === 'Drop-off' ? 60 : 52
  const letter = target === 'Pickup' ? 'A' : target === 'Drop-off' ? 'B' : target.replace('Stop ', '')
  const tip = up ? 5 : pinHeight
  const head = up ? 35 : 34
  const labelY = up ? 50 : 1
  const shape = up
    ? 'M32 5 C33.5 23 44 23 44 35 a12 12 0 1 1 -24 0 C20 23 30.5 23 32 5Z'
    : 'M32 64 C30.5 46 20 46 20 34 a12 12 0 1 1 24 0 C44 46 33.5 46 32 64Z'
  return (
    <View
      accessible
      accessibilityRole="image"
      accessibilityLabel={target + ' location'}
      style={{ position: 'absolute', left: x - 32, top: y - tip }}
      pointerEvents="none"
    >
      <Svg width={64} height={pinHeight + 5}>
        <Path d={shape} stroke="#fff" strokeWidth={2} strokeLinejoin="round" />
        <Path d={shape} fill={color} />
        <Circle cx={32} cy={tip} r={4} fill={color} stroke="#fff" strokeWidth={1.5} />
        <Text x={32} y={head + 5} fontSize={14} fontWeight="bold" textAnchor="middle" fill="#fff">
          {letter}
        </Text>
        <Rect
          x={32 - width / 2}
          y={labelY}
          width={width}
          height={18}
          rx={5}
          fill={color}
          stroke="#fff"
          strokeWidth={1.4}
        />
        <Text x={32} y={labelY + 13} fontSize={12} fontWeight="bold" textAnchor="middle" fill="#fff">
          {target}
        </Text>
      </Svg>
    </View>
  )
}

const colors: Record<Stage, string> = {
  scheduled: '#6bb301',
  en_route: '#f4cb24',
  arrived: '#ed831f',
  in_progress: '#ed6553',
  completed: '#68727c',
}

export function carScale(metresPerPixel: number) {
  return Math.max(0.58, Math.min(1, 1 + 0.16 * Math.log2(metresPerPixel / 4)))
}

// Match Dispatch's fleet car. Keep the centre on the latest fix at every zoom.
export function DriverCar({ x, y, progress, resolution }: Location & { progress: Stage; resolution: number }) {
  const scale = carScale(resolution)
  return (
    <View
      accessible
      accessibilityRole="image"
      accessibilityLabel="Your location"
      style={{ position: 'absolute', left: x - 10, top: y - 19.5 }}
      pointerEvents="none"
    >
      <Svg width={20} height={39}>
        <G translateX={10 * (1 - scale)} translateY={19.5 * (1 - scale)} scale={scale} strokeLinejoin="round">
          <Path fill="#393e40" d="M1.8 6h16.4v5H1.8zM1.8 27h16.4v6H1.8z" />
          <Path
            fill={colors[progress]}
            stroke="#353832"
            strokeWidth={0.64}
            d="M2 7.3Q2 .6 10 .6t8 6.7V14l1.7 1v1.6l-1.7-.5V33q0 5.2-6 5.2H8q-6 0-6-5.2V16.1l-1.7.5V15L2 14Z"
          />
          <Path fill="#fff" d="M4.2 10.2q5.8-1.6 11.6 0L14.7 17H5.3ZM4.8 33q5.2 1.8 10.4 0l.4 2.6q-5.6 1.3-11.2 0Z" />
          <Path fill="#fff" d="M2.8 15.4l1.2 1.8v4.6H2.8ZM2.8 23.4H4v5.2l-1.2 1ZM17.2 15.4L16 17.2v4.6h1.2ZM17.2 23.4H16v5.2l1.2 1Z" />
          <Path fill="none" stroke="#0005" strokeWidth={0.55} d="M4.8 17v12M15.2 17v12M2.8 22.5H4m12 0h1.2" />
          <Path fill="white" d="M2.5 6Q3 3.2 5.5 2l-2 4ZM17.5 6Q17 3.2 14.5 2l2 4Z" />
          <Path fill="#202727" d="M2.6 34h1.2l.6 2.3q-1.7-.4-1.8-2.3M17.4 34h-1.2l-.6 2.3q1.7-.4 1.8-2.3" />
        </G>
      </Svg>
    </View>
  )
}
