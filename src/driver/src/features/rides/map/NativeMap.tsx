import { useCallback, useEffect, useRef, useState } from 'react'
import { StyleSheet, View } from 'react-native'
import MapView, { Marker, PROVIDER_GOOGLE } from 'react-native-maps'
import type { Point } from '../../../core/models/driver'
import { useTheme } from '../../../core/ui/Appearance'
import { Floating, IconButton } from '../../../core/ui/Navigation'

// Raster exports of the existing DriverCar artwork. The SDK can move this
// bitmap directly without rendering a React marker view on each GPS fix.
const car = require('./driver-car.png')

type Props = {
  point: Point
  driver?: Point
  target: string
  placeId?: string
}

export function NativeMap({ point, driver, target, placeId }: Props) {
  const { palette: c, dark } = useTheme()
  const view = useRef<MapView>(null)
  const [ready, setReady] = useState(false)
  const [{ width, height }, measure] = useState({ width: 0, height: 0 })
  const frame = useRef({ target: '', includedDriver: false, manual: false })
  const key = [target, placeId, point.latitude, point.longitude].join('/')

  const center = useCallback(
    (requested: boolean) => {
      const map = view.current
      if (!map || !ready || width < 64 || height < 64) return
      const previous = frame.current
      // Allow one initial fit when GPS arrives late. From then on, update
      // markers in place until the target changes or the driver recenters.
      if (!requested && previous.target === key && (previous.manual || previous.includedDriver || !driver))
        return
      frame.current = { target: key, includedDriver: !!driver, manual: false }
      if (
        !driver ||
        (Math.abs(point.latitude - driver.latitude) < 0.0001 &&
          Math.abs(point.longitude - driver.longitude) < 0.0001)
      ) {
        map.setCamera({ center: point, zoom: driver ? 17 : 15 })
        return
      }
      const side = Math.min(42, Math.floor(width / 5))
      map.fitToCoordinates([point, { latitude: driver.latitude, longitude: driver.longitude }], {
        edgePadding: {
          top: Math.min(112, Math.floor(height * 0.38)),
          bottom: Math.min(48, Math.floor(height * 0.2)),
          left: side,
          right: side,
        },
        animated: requested,
      })
    },
    [key, ready, width, height, point, driver],
  )

  useEffect(() => center(false), [center])

  return (
    <View
      style={{ flex: 1 }}
      accessibilityLabel="Google trip map"
      onLayout={({ nativeEvent: { layout } }) => measure({ width: layout.width, height: layout.height })}
    >
      <MapView
        ref={view}
        provider={PROVIDER_GOOGLE}
        style={StyleSheet.absoluteFill}
        initialRegion={{ ...point, latitudeDelta: 0.016, longitudeDelta: 0.016 }}
        maxZoomLevel={18}
        userInterfaceStyle={dark ? 'dark' : 'light'}
        onMapReady={() => setReady(true)}
        onRegionChangeStart={(_, details) => {
          if (details?.isGesture) frame.current.manual = true
        }}
        showsUserLocation={false}
        showsMyLocationButton={false}
        moveOnMarkerPress={false}
        toolbarEnabled={false}
        zoomControlEnabled={false}
        rotateEnabled={false}
        pitchEnabled={false}
        showsCompass={false}
      >
        <Marker
          identifier="target"
          accessibilityLabel={target + ' location'}
          coordinate={point}
          pinColor={target === 'Pickup' ? '#008564' : target === 'Drop-off' ? '#ce4134' : '#804cbf'}
          tracksViewChanges={false}
          anchor={{ x: 0.5, y: 1 }}
        />
        {driver && (
          <Marker
            identifier="driver"
            accessibilityLabel="Your location"
            image={car}
            anchor={{ x: 0.5, y: 0.5 }}
            zIndex={2}
            coordinate={{ latitude: driver.latitude, longitude: driver.longitude }}
            tracksViewChanges={false}
          />
        )}
      </MapView>
      <Floating interactive style={{ position: 'absolute', right: 12, top: 12 }}>
        <IconButton name="location" label="Recenter map" color={c.primary} onPress={() => center(true)} />
      </Floating>
    </View>
  )
}
