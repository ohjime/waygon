import { useCallback, useEffect, useRef, useState } from 'react'
import { Platform, StyleSheet, View } from 'react-native'
import MapView, { Marker, PROVIDER_GOOGLE } from 'react-native-maps'
import type { Point } from '../../../core/models/driver'
import { useTheme } from '../../../core/ui/Appearance'
import { Floating, IconButton } from '../../../core/ui/Navigation'
import { DriverPin, pinLift, TargetPin } from './Markers'

const night = [
  { elementType: 'geometry', stylers: [{ color: '#1d2c3a' }] },
  { elementType: 'labels.text.fill', stylers: [{ color: '#c7d6e3' }] },
  { elementType: 'labels.text.stroke', stylers: [{ color: '#1d2c3a' }] },
  { featureType: 'road', elementType: 'geometry', stylers: [{ color: '#495e70' }] },
  { featureType: 'road.highway', elementType: 'geometry', stylers: [{ color: '#778997' }] },
  { featureType: 'poi.park', elementType: 'geometry', stylers: [{ color: '#19483f' }] },
  { featureType: 'water', elementType: 'geometry', stylers: [{ color: '#164a73' }] },
]

type Props = {
  point: Point
  driver?: Point
  target: string
  bottom: number
  google: boolean
}

export function NativeMap({ point, driver, target, bottom, google }: Props) {
  const { dark, palette: c } = useTheme()
  const view = useRef<MapView>(null)
  const [ready, setReady] = useState(false)
  const [following, follow] = useState(true)
  const [{ width, height }, measure] = useState({ width: 0, height: 0 })
  const pad = Math.min(bottom, height * 0.5)
  const top = Math.min(62, height * 0.23)
  const region = {
    latitude: point.latitude,
    longitude: point.longitude,
    latitudeDelta: 0.018,
    longitudeDelta: 0.025,
  }
  const lat = point.latitude,
    lon = point.longitude
  const fromLat = driver?.latitude,
    fromLon = driver?.longitude
  const [span, setSpan] = useState(region)
  const lift = driver
    ? pinLift(
        ((driver.longitude - lon) * width) / span.longitudeDelta,
        ((lat - driver.latitude) * height) / span.latitudeDelta,
      )
    : 0
  const center = useCallback(() => {
    if (!ready || !height) return
    const to = { latitude: lat, longitude: lon }
    if (fromLat === undefined || fromLon === undefined) {
      view.current?.animateToRegion({ ...to, latitudeDelta: 0.018, longitudeDelta: 0.025 }, 320)
      return
    }
    // A minimum span keeps both SDKs from zooming to a single point on arrival.
    const midLat = (lat + fromLat) / 2
    const midLon = (lon + fromLon) / 2
    const dy = Math.max(0.00055, Math.abs(lat - midLat))
    const dx = Math.max(0.00085, Math.abs(lon - midLon))
    view.current?.fitToCoordinates(
      [
        { latitude: midLat - dy, longitude: midLon - dx },
        { latitude: midLat + dy, longitude: midLon + dx },
      ],
      {
        edgePadding: {
          top: Math.min(65, Math.round(height * 0.17)),
          left: 50,
          right: 65,
          bottom: Math.min(28, Math.round(height * 0.1)),
        },
        animated: true,
      },
    )
  }, [lat, lon, fromLat, fromLon, height, ready])
  useEffect(() => {
    if (following) center()
  }, [center, following, pad])
  return (
    <View
      style={{ flex: 1 }}
      onLayout={({ nativeEvent: { layout } }) => measure({ width: layout.width, height: layout.height })}
    >
      <MapView
        ref={view}
        provider={google ? PROVIDER_GOOGLE : undefined}
        style={StyleSheet.absoluteFill}
        initialRegion={region}
        mapPadding={{ top, right: 0, bottom: pad, left: 0 }}
        userInterfaceStyle={dark ? 'dark' : 'light'}
        customMapStyle={Platform.OS === 'android' && dark ? night : undefined}
        onMapReady={() => setReady(true)}
        onPanDrag={() => follow(false)}
        onRegionChangeComplete={(visible, details) => {
          if (visible.latitudeDelta > 0 && visible.longitudeDelta > 0) setSpan(visible)
          if (details?.isGesture) follow(false)
        }}
        toolbarEnabled={false}
        showsUserLocation={false}
        showsMyLocationButton={false}
      >
        <Marker
          coordinate={point}
          anchor={{ x: 0.5, y: 1 }}
          centerOffset={{ x: 0, y: -(54 + lift) / 2 }}
          title={target}
        >
          <TargetPin target={target} lift={lift} />
        </Marker>
        {driver && (
          <Marker
            coordinate={{ latitude: driver.latitude, longitude: driver.longitude }}
            title="Your location"
            anchor={{ x: 0.5, y: 0.5 }}
            zIndex={2}
          >
            <DriverPin />
          </Marker>
        )}
      </MapView>
      <Floating interactive style={{ position: 'absolute', right: 12, top: 14 }}>
        <IconButton
          name="location"
          label="Recenter map"
          color={c.primary}
          onPress={() => {
            if (following) center()
            else follow(true)
          }}
        />
      </Floating>
    </View>
  )
}
