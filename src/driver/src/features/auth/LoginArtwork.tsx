import { StyleSheet, View } from 'react-native'
import Svg, { Circle, Defs, G, Path, Pattern, Rect } from 'react-native-svg'
import { colors } from '../../core/theme'

const secondaryStops = [
  [145, 738],
  [354, 624],
  [482, 394],
  [562, 186],
] as const

const primaryStops = [
  [83, 603],
  [199, 544],
  [292, 355],
  [380, 148],
] as const

export function LoginArtwork({ height }: { height: number }) {
  return (
    <View
      accessible={false}
      importantForAccessibility="no-hide-descendants"
      style={[styles.container, { height }]}
    >
      <Svg
        width="100%"
        height="100%"
        viewBox="0 0 640 840"
        preserveAspectRatio="xMidYMid slice"
      >
        <Defs>
          <Pattern id="streets" width={152} height={104} patternUnits="userSpaceOnUse">
            <Path
              d="M0 0H152V104H0ZM38 0v104m38 0V0m38 0v104M0 52h152"
              fill="none"
              stroke={colors.mint}
              strokeWidth={1.5}
              opacity={0.15}
            />
            <Path
              d="M0 0H152V104"
              fill="none"
              stroke={colors.mint}
              strokeWidth={5}
              opacity={0.18}
            />
          </Pattern>
        </Defs>
        <Rect width={640} height={840} fill={colors.navy} />
        <G transform="translate(320, 420) rotate(-26) translate(-320, -420)">
          <Rect x={-320} y={-200} width={1280} height={1280} fill="url(#streets)" />
        </G>
        <Path
          d="M-40 415C130 160 195 608 371 436S495 175 711 238"
          stroke={colors.water}
          strokeWidth={66}
          fill="none"
        />
        <G fill="none" strokeLinecap="round" strokeLinejoin="round">
          <Path
            d="M-24 215h150q26 0 45 19l277 277q19 19 45 19h180M305 680v190"
            stroke={colors.mint}
            strokeWidth={8}
            opacity={0.35}
          />
          <Path
            d="M-24 738h224q40 0 68-28l192-192q22-22 22-54V298q0-32 22-54L678 70"
            stroke={colors.navy}
            strokeWidth={22}
          />
          <Path
            d="M-24 738h224q40 0 68-28l192-192q22-22 22-54V298q0-32 22-54L678 70"
            stroke={colors.secondary}
            strokeWidth={9}
          />
          <Path
            d="M-40 603h157q23 0 40-17l118-118q17-17 17-42V263q0-27 20-47l102-102q17-17 17-41V-22"
            stroke={colors.navy}
            strokeWidth={26}
          />
          <Path
            d="M-40 603h157q23 0 40-17l118-118q17-17 17-42V263q0-27 20-47l102-102q17-17 17-41V-22"
            stroke={colors.mint}
            strokeWidth={11}
          />
        </G>
        {secondaryStops.map(([x, y]) => (
          <Circle
            key={`secondary-${x}-${y}`}
            cx={x}
            cy={y}
            r={11}
            fill={colors.navy}
            stroke={colors.secondary}
            strokeWidth={6}
          />
        ))}
        {primaryStops.map(([x, y]) => (
          <Circle
            key={`primary-${x}-${y}`}
            cx={x}
            cy={y}
            r={11}
            fill={colors.navy}
            stroke={colors.mint}
            strokeWidth={6}
          />
        ))}
        <G transform="translate(292, 410)">
          <Circle cx={0} cy={0} r={79} fill={colors.mint} opacity={0.12} />
          <Circle cx={0} cy={0} r={58} fill={colors.mint} opacity={0.2} />
          <Circle
            cx={0}
            cy={0}
            r={39}
            fill={colors.mint}
            stroke={colors.navy}
            strokeWidth={5}
          />
          <Path
            d="M0 -21 L17 17 L0 9 L-17 17 Z"
            fill={colors.navy}
            stroke={colors.navy}
            strokeLinejoin="round"
            strokeWidth={3}
          />
        </G>
      </Svg>
    </View>
  )
}

const styles = StyleSheet.create({
  container: {
    width: '100%',
    backgroundColor: colors.navy,
    overflow: 'hidden',
  },
})
