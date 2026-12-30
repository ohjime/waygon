import { useMemo, useState } from 'react'
import {
  ActivityIndicator,
  Animated,
  PanResponder,
  StyleSheet,
  View,
  useAnimatedValue,
  type GestureResponderEvent,
} from 'react-native'
import Svg, { Path } from 'react-native-svg'
import type { Stage } from '../../../core/models/rides'
import type { Point } from '../../../core/models/driver'
import { useTheme } from '../../../core/ui/Appearance'
import { Floating, IconButton } from '../../../core/ui/Navigation'
import { DriverCar, LocationPin, pinHeight, pinUp } from './Markers'

type Camera = { x: number; y: number; resolution: number }
type Size = { width: number; height: number }
type MapProps = { progress: Stage; point: Point; driver?: Point; bottom: number; target: string }

// Project only the supplied pins on a north-up grid centred at the active stop.
// This transform is for the screen only. It does not measure a trip or price it.
export function project(point: Point, origin: Point) {
  const longitude = ((point.longitude - origin.longitude + 540) % 360) - 180
  return {
    x: longitude * 111195 * Math.cos((origin.latitude * Math.PI) / 180),
    y: (origin.latitude - point.latitude) * 111195,
  }
}

// Exclude the toolbar and badges from the fit. A manual pan or zoom holds
// the driver's chosen view until they press the recenter control.
export function fit(
  point: Point,
  driver: Point | undefined,
  { width, height }: Size,
  bottom: number,
): Camera {
  const to = project(point, point)
  const from = driver ? project(driver, point) : to
  const dx = Math.abs(from.x - to.x),
    dy = Math.abs(from.y - to.y)
  const room = height - bottom
  // Keep the measured badge area intact. On very short maps,
  // use the gap between the left tools and the recenter control, too.
  const crowded = room < 200
  const left = crowded ? (driver ? 144 : 200) : driver ? 64 : 78
  const right = crowded ? 88 : driver ? 92 : 78
  let top = crowded ? pinHeight + 4 : pinHeight + 70
  let base = bottom + (driver ? 24 : 8)
  let resolution = Math.max(
    driver ? Math.max(0.8, Math.min(5, Math.hypot(dx, dy) / 145)) : 5,
    dx / Math.max(20, width - left - right),
    dy / Math.max(1, height - top - base),
  )
  if (driver && pinUp(dx / resolution, (from.y - to.y) / resolution)) {
    // With the label below its tip the car can use the space above it.
    top = crowded ? 24 : 90
    base = bottom + pinHeight + 4
    resolution = Math.max(resolution, dy / Math.max(1, height - base - top))
  }
  return {
    x: (to.x + from.x) / 2 + ((right - left) / 2) * resolution,
    y: (to.y + from.y) / 2 + ((base - top) / 2) * resolution,
    resolution,
  }
}

function Pins({
  camera,
  size,
  point,
  driver,
  progress,
  target,
}: { camera: Camera; size: Size } & Omit<MapProps, 'bottom'>) {
  const { palette: c } = useTheme()
  const { width, height } = size
  const { x, y, resolution: r } = camera
  const from = driver && project(driver, point)
  const up = !!from && pinUp(from.x / r, from.y / r)
  const tx = width / 2 - x / r
  const ty = height / 2 - y / r
  // A quiet, zoomable grid gives the pins a frame without streets or map tiles.
  const step = 2 ** Math.ceil(Math.log2(r * 30)) / r
  let grid = ''
  for (let i = tx % step; i < width; i += step) grid += 'M' + i + ' 0V' + height
  for (let j = ty % step; j < height; j += step) grid += 'M0 ' + j + 'H' + width
  return (
    <View style={{ ...size, backgroundColor: c.soft }}>
      <Svg width={width} height={height} pointerEvents="none">
        <Path d={grid} stroke={c.line} strokeWidth={1} opacity={0.55} fill="none" />
      </Svg>
      {from && <DriverCar x={tx + from.x / r} y={ty + from.y / r} progress={progress} resolution={r} />}
      <LocationPin x={tx} y={ty} target={target} up={up} />
    </View>
  )
}

function zoomLevel(camera: Camera, factor: number) {
  return Math.max(0.75, Math.min(1000000, camera.resolution / factor))
}

function spread(e: GestureResponderEvent) {
  const [a, b] = e.nativeEvent.touches
  return b ? Math.hypot(a.pageX - b.pageX, a.pageY - b.pageY) : 0
}

function mapResponder(
  camera: Camera,
  move: (next: Camera) => void,
  x: Animated.Value,
  y: Animated.Value,
  scale: Animated.Value,
) {
  let pinch = 0,
    zoom = 1,
    dx = 0,
    dy = 0
  function reset() {
    x.setValue(0)
    y.setValue(0)
    scale.setValue(1)
    pinch = dx = dy = 0
    zoom = 1
  }
  return PanResponder.create({
    onStartShouldSetPanResponder: () => true,
    onPanResponderGrant: reset,
    onPanResponderMove: (e, gesture) => {
      const distance = spread(e)
      if (distance) {
        if (!pinch) pinch = distance
        zoom = distance / pinch
        scale.setValue(camera.resolution / zoomLevel(camera, zoom))
      } else if (!pinch) {
        dx = gesture.dx
        dy = gesture.dy
        x.setValue(dx)
        y.setValue(dy)
      }
    },
    onPanResponderRelease: () => {
      if (!pinch && Math.hypot(dx, dy) < 4) return reset()
      const next = {
        x: camera.x - dx * camera.resolution,
        y: camera.y - dy * camera.resolution,
        resolution: zoomLevel(camera, zoom),
      }
      move(next)
      reset()
    },
    onPanResponderTerminate: reset,
  })
}

export function LocalMap(props: MapProps) {
  const { palette: c } = useTheme()
  const [size, measure] = useState<Size>({ width: 0, height: 0 })
  return (
    <View
      accessibilityLabel="Local trip map"
      style={[s.map, { backgroundColor: c.soft }]}
      onLayout={(e) => measure({ width: e.nativeEvent.layout.width, height: e.nativeEvent.layout.height })}
    >
      {size.width && size.height ? (
        <Viewport key={props.target + '/' + props.point.latitude + '/' + props.point.longitude} {...props} size={size} />
      ) : (
        <ActivityIndicator accessibilityLabel="Loading map" color={c.primary} />
      )}
    </View>
  )
}

function Viewport({ point, driver, bottom, progress, target, size }: MapProps & { size: Size }) {
  const { palette: c } = useTheme()
  const [manual, move] = useState<Camera>()
  const from = driver
  const camera = manual ?? fit(point, from, size, bottom)
  const scale = useAnimatedValue(1)
  const x = useAnimatedValue(0)
  const y = useAnimatedValue(0)
  const resolution = (factor: number) => zoomLevel(camera, factor)
  // Move the pins together during a drag. Rebuild the viewport once
  // on release, keeping only transient gesture values inside this responder.
  const pan = useMemo(() => {
    return mapResponder(camera, move, x, y, scale)
  }, [camera, x, y, scale])

  return (
    <>
      <Animated.View
        {...pan.panHandlers}
        style={{ transform: [{ translateX: x }, { translateY: y }, { scale }] }}
        renderToHardwareTextureAndroid
      >
        <Pins
          point={point}
          driver={from}
          progress={progress}
          target={target}
          camera={camera}
          size={{ width: size.width + 180, height: size.height + 180 }}
        />
      </Animated.View>
      <Floating interactive style={s.tools}>
        <IconButton name="location" label="Recenter map" color={c.primary} onPress={() => move(undefined)} />
        {size.height > 270 && (
          <>
            <IconButton
              name="plus"
              size={20}
              label="Zoom in"
              onPress={() => move({ ...camera, resolution: resolution(2) })}
              disabled={camera.resolution <= 0.75}
            />
            <IconButton
              name="minus"
              size={20}
              label="Zoom out"
              onPress={() => move({ ...camera, resolution: resolution(0.5) })}
              disabled={camera.resolution >= 1000000}
            />
          </>
        )}
      </Floating>
    </>
  )
}

const s = StyleSheet.create({
  map: { flex: 1, alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
  tools: { position: 'absolute', right: 12, top: 14 },
})
