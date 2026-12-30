import { mockPolicy } from '../src/core/clients/mockRides'
import AsyncStorage from '@react-native-async-storage/async-storage'
import { act, fireEvent, render, screen, within } from '@testing-library/react-native'
import { ActionSheetIOS, Appearance, Linking, Platform, processColor, type ActionSheetIOSOptions } from 'react-native'
import { App } from '../src/app/App'
import { createRepositories } from '../src/app/bootstrap'
import { edmontonTime } from '../src/core/models/pickup'
import type { Work } from '../src/core/models/rides'
import { sections } from '../src/features/rides/RideBoard'
import { createShift } from '../src/features/rides/shift'
import { fit, project } from '../src/features/rides/map/LocalMap'
import { carScale, DriverCar, LocationPin, pinHeight, pinUp } from '../src/features/rides/map/Markers'
import * as Location from 'expo-location'
import { signedIn } from './rideFixtures'
import { advance, back, button, layoutMap } from './driverUI'

jest.mock(
  'react-native-safe-area-context',
  () => jest.requireActual('react-native-safe-area-context/jest/mock').default,
)
jest.mock('expo-constants', () => ({ expoConfig: { version: '0.4.0' } }))

afterEach(async () => {
  jest.restoreAllMocks()
  await AsyncStorage.clear()
  jest.clearAllMocks()
})

const press = async (text: string) => fireEvent.press(await screen.findByText(text))

async function board(change?: (work: Work) => void) {
  const send = await signedIn()
  const calls = jest.fn(async (path: string, options: RequestInit) => {
    const original = await send(path, options)
    if (!change || !path.endsWith('/work')) return original
    const work = await original.json()
    if (work.online) change(work)
    return new Response(JSON.stringify(work))
  })
  const connect = () => createRepositories('local', calls)
  await render(<App startMode="local" connect={connect} />)
  await press('Go online')
  return calls
}

test('only open jobs move at Edmonton midnight, including across both daylight saving offsets', () => {
  const empty = createShift(createRepositories('mock').rides).snapshot()
  const example = { id: 'R1', version: 1, service: 'Van', passengers: 2, pickup: 'Plaza' }
  for (const [day, zone] of [
    // Historical dates exercise both offsets across platform time-zone releases.
    ['2025-07-11', '-06:00'],
    ['2025-12-30', '-07:00'],
  ]) {
    const job = { ...example, pickupAt: day + 'T00:00:00' + zone }
    const at = Date.parse(job.pickupAt)
    const state = { ...empty, available: [job], permissions: { ...mockPolicy } }
    expect(edmontonTime(at).date).toBe(day)
    expect(sections(state, 'Future', at - 1)[0].data).toEqual([job])
    expect(sections(state, 'Available', at - 1)).toEqual([])
    expect(sections(state, 'Future', at)).toEqual([])
    expect(sections(state, 'Available', at)[0].data).toEqual([job])
    state.permissions.viewJobs = false
    expect(sections(state, 'Available', at)).toEqual([])
    expect(sections(state, 'Future', at - 1)).toEqual([])
  }
})

test('system, light and dark take effect in the open sheet and only the preference is saved', async () => {
  const set = jest.spyOn(Appearance, 'setColorScheme')
  await AsyncStorage.setItem('waygon.appearance.v1', 'dark')
  const send = await signedIn()
  await render(<App startMode="local" connect={() => createRepositories('local', send)} />)
  await button('Settings')
  await press('Appearance')
  expect(screen.getByLabelText('Dark').props.accessibilityState.checked).toBe(true)
  await button('Light')
  expect(set).toHaveBeenLastCalledWith('light')
  expect(await AsyncStorage.getItem('waygon.appearance.v1')).toBe('light')
  await button('System')
  expect(set).toHaveBeenLastCalledWith('auto')
  expect(await AsyncStorage.getAllKeys()).toEqual(['waygon.appearance.v1'])
})

test('a later job is redacted until claimed, stays in My Rides and reaches its intermediate stop', async () => {
  await board()
  await press('Future')
  expect(screen.queryByText('Orchard Plaza')).toBeNull()
  await press('Hilltop Centre')
  expect(screen.queryByText('Westlake Clinic')).toBeNull()
  expect(screen.queryByLabelText('Call rider')).toBeNull()
  await press('Claim job')
  await press('Confirm claim')
  expect(await screen.findByLabelText('Show ride details')).toBeTruthy()
  await back()
  expect(screen.getByRole('tab', { name: 'My Rides', selected: true })).toBeTruthy()
  await press('Sam Rivera')
  await advance('Mark en route')
  await advance('Mark arrived')
  await advance('Start trip')
  expect(screen.queryByLabelText('Complete trip')).toBeNull()
  await press('Complete stop 1')
  await press('Confirm stop')
  expect(await screen.findByLabelText('Complete trip')).toBeTruthy()
})

test('a tap is only a review and skipping en route follows fleet policy', async () => {
  jest.replaceProperty(mockPolicy, 'markEnRoute', false)
  const calls = await board()
  await press('Northview Centre')
  expect(screen.queryByLabelText('Mark en route')).toBeNull()
  await button('Mark arrived')
  await press('Go back')
  expect(calls.mock.calls.some(([path]) => path.endsWith('/progress'))).toBe(false)
  await advance('Mark arrived')
  expect(await screen.findByLabelText('Start trip')).toBeTruthy()
  expect(calls.mock.calls.filter(([path]) => path.endsWith('/progress'))).toHaveLength(1)
})

test('a withdrawn assignment immediately closes the ride and its draft message', async () => {
  let remove = false
  await board((work) => {
    if (!remove) return
    work.mine = []
    work.notices = [{ id: 'gone', rideId: 'RES-OW1001', kind: 'removed' }]
  })
  await press('Northview Centre')
  await button('Message dispatch')
  await fireEvent.changeText(screen.getByLabelText('Message to dispatch'), 'Still here')
  remove = true
  await button('Refresh')
  expect(await screen.findByText('No longer assigned to you · RES-OW1001')).toBeTruthy()
  expect(screen.queryByDisplayValue('Still here')).toBeNull()
  expect(screen.queryByText('Casey Ellis')).toBeNull()
  expect(screen.queryByLabelText('Ride options')).toBeNull()
})

test('a newly visible job has an in-app notice and losing permission closes its preview', async () => {
  let phase = 0
  await board((work) => {
    if (!phase) work.available = []
    if (phase === 2) work.permissions.viewJobs = false
  })
  expect(screen.queryByText('New ride available')).toBeNull()
  phase = 1
  await button('Refresh')
  await press('New ride available')
  expect(await screen.findByText('Available ride')).toBeTruthy()
  phase = 2
  await button('Refresh')
  expect(screen.queryByText('Available ride')).toBeNull()
  expect(screen.queryByText('Available')).toBeNull()
  expect(screen.queryByText('Future')).toBeNull()
  expect(screen.queryByText('Orchard Plaza')).toBeNull()
})

test('native iOS ride options require a separate confirmation before releasing an assignment', async () => {
  jest.replaceProperty(Platform, 'OS', 'ios')
  let menu: ActionSheetIOSOptions | undefined
  let choose: ((index: number) => void) | undefined
  jest.spyOn(ActionSheetIOS, 'showActionSheetWithOptions').mockImplementation((options, select) => {
    menu = options
    choose = select
  })
  const calls = await board()
  await press('Northview Centre')
  await button('Ride options')
  expect(menu?.options).toContain('Release ride')
  expect(menu?.destructiveButtonIndex).toBe(menu?.options.indexOf('Cancel ride'))
  await act(() => choose!(menu!.options.indexOf('Release ride')))
  expect(calls.mock.calls.some(([path]) => path.endsWith('/actions'))).toBe(false)
  await press('Confirm release')
  expect(await screen.findByText(/RES-OW1001 · Ride released/)).toBeTruthy()
  expect(screen.queryByText('Casey Ellis')).toBeNull()
})

test('ratings are Dispatch feedback, not the rating given by the driver', async () => {
  await board()
  await button('Settings')
  await press('Ratings')
  expect(await screen.findByLabelText('5 out of 5 stars')).toBeTruthy()
  expect(screen.getByText('Arrived on time.')).toBeTruthy()
  expect(screen.queryByText('Rate ride')).toBeNull()
})

test('raw pins are centred anywhere and wrap across the antimeridian', () => {
  const point = { latitude: -23, longitude: 179.99 }
  expect(project(point, point)).toEqual({ x: 0, y: 0 })
  const east = project({ latitude: -22.99, longitude: -179.99 }, point)
  expect(east.x).toBeGreaterThan(0)
  expect(east.x).toBeLessThan(2300)
  expect(east.y).toBeLessThan(0)
})

test('the offline view shows API and phone pins without road data, labels or a directions request', async () => {
  const permission = { granted: true } as Location.LocationPermissionResponse
  jest.mocked(Location.getForegroundPermissionsAsync).mockResolvedValueOnce(permission)
  let change: (position: Location.LocationObject) => void = () => {}
  jest.mocked(Location.watchPositionAsync).mockImplementationOnce(async (_, receive) => {
    change = receive
    return { remove: jest.fn() }
  })
  const calls = await board()
  await press('Northview Centre')
  await layoutMap()
  for (const [latitude, longitude] of [[53.5376,-113.5042],[53.5925,-113.6234]]) {
    await act(async () => change({ coords: { latitude, longitude }, timestamp: Date.now() } as Location.LocationObject))
    expect(await screen.findByLabelText('Your location')).toBeTruthy()
    expect(screen.getByLabelText('Pickup location')).toBeTruthy()
    const map = screen.getByLabelText('Local trip map')
    const labels = map.queryAll(({ props }) => typeof props.content === 'string')
    expect(labels.map(({ props }) => props.content)).toEqual(['A'])
    expect(map.queryAll(({ props }) => typeof props.d === 'string' && /^M[0-9M ,\-]{100,}/.test(props.d))).toHaveLength(0)
  }
  expect(calls.mock.calls.some(([path]) => /route|directions|streets|places/.test(path))).toBe(false)
})

test('driver and labelled target pins fit clear of the badge row, including after a long pickup approach', () => {
  const pickup = { latitude: 53.5436, longitude: -113.4896 }
  for (const driver of [
    { latitude: 53.5376, longitude: -113.5042 },
    { latitude: 53.61, longitude: -113.47 },
    pickup,
  ]) {
    for (const size of [
      { width: 412, height: 450 },
      { width: 320, height: 240 },
    ]) {
      const camera = fit(pickup, driver, size, 90)
      for (const point of [driver, pickup]) {
        const offset = project(point, pickup)
        const x = (offset.x - camera.x) / camera.resolution + size.width / 2
        const y = (offset.y - camera.y) / camera.resolution + size.height / 2
        expect(x).toBeGreaterThan(42)
        expect(x).toBeLessThan(size.width - 75)
        const up = pinUp(
          (project(driver, pickup).x - project(pickup, pickup).x) / camera.resolution,
          (project(driver, pickup).y - project(pickup, pickup).y) / camera.resolution,
        )
        const isCar = point === driver && driver !== pickup
        expect(y).toBeGreaterThan(isCar ? 20 : up ? 5 : pinHeight)
        expect(y + (isCar ? 20 : up ? pinHeight : 5)).toBeLessThanOrEqual(size.height - 90)
        expect(y).toBeLessThan(size.height - 85)
      }
    }
  }
})

test('a pin can turn over while its dot and the fleet car stay on their actual coordinates', async () => {
  expect(pinUp(0, -25)).toBe(true)
  expect(pinUp(0, 25)).toBe(false)
  expect(pinUp(60, -25)).toBe(false)
  expect(pinUp(0, -90)).toBe(false)
  for (const up of [false, true]) {
    const screen = await render(<LocationPin x={130} y={90} up={up} target="Drop-off" />)
    const marker = screen.getByLabelText('Drop-off location')
    const dot = marker.queryAll(({ props }) => Number(props.r) === 4)[0]
    expect(marker.props.style.left + Number(dot.props.cx)).toBe(130)
    expect(marker.props.style.top + Number(dot.props.cy)).toBe(90)
    expect(marker.queryAll(({ props }) => props.content === 'B')).not.toHaveLength(0)
    await screen.unmount()
  }
  expect(carScale(0.8)).toBeLessThan(carScale(4))
  expect(carScale(16)).toBe(1)
  const car = await render(<DriverCar x={190} y={102} progress="in_progress" resolution={1} />)
  const marker = car.getByLabelText('Your location')
  expect(marker.props.style.left + 10).toBe(190)
  expect(marker.props.style.top + 19.5).toBe(102)
  expect(marker.queryAll(({ props }) => props.fill?.payload === processColor('#ed6553'))).not.toHaveLength(0)
  expect(marker.queryAll(({ props }) => !!props.content)).toHaveLength(0)
})

test('a short map at 200% text size keeps both markers above the measured badge area', () => {
  const pickup = { latitude: 53.5436, longitude: -113.4896 }
  const size = { width: 320, height: 227 }
  const bottom = 106
  const close = { ...pickup, latitude: 53.5433 }
  expect(fit(pickup, close, size, bottom).resolution).toBeLessThan(2)
  for (const driver of [
    close,
    { latitude: 53.5376, longitude: -113.5042 },
    { latitude: 53.61, longitude: -113.47 },
    pickup,
  ]) {
    const camera = fit(pickup, driver, size, bottom)
    const [car, rider] = [driver, pickup].map((point) => ({
      x: (project(point, pickup).x - camera.x) / camera.resolution + size.width / 2,
      y: (project(point, pickup).y - camera.y) / camera.resolution + size.height / 2,
    }))
    const up = pinUp(car.x - rider.x, car.y - rider.y)
    expect(car.y - 20).toBeGreaterThan(0)
    expect(car.y + 20).toBeLessThanOrEqual(size.height - bottom)
    expect(rider.y - (up ? 5 : pinHeight)).toBeGreaterThan(0)
    expect(rider.y + (up ? pinHeight : 5)).toBeLessThanOrEqual(size.height - bottom)
    for (const marker of [rider, car]) {
      expect(marker.x).toBeGreaterThan(141)
      expect(marker.x).toBeLessThan(235)
    }
  }
})

test('a pickup is visible without permission, and Show me can be declined without blocking the ride', async () => {
  await board()
  await press('Northview Centre')
  await layoutMap()
  expect(await screen.findByLabelText('Pickup location')).toBeTruthy()
  expect(screen.queryByLabelText('Your location')).toBeNull()
  expect(Location.requestForegroundPermissionsAsync).not.toHaveBeenCalled()
  await button('Show my location')
  expect(await screen.findByLabelText('Location settings')).toBeTruthy()
  expect(Location.requestForegroundPermissionsAsync).toHaveBeenCalledTimes(1)
  expect(Location.watchPositionAsync).not.toHaveBeenCalled()
  await advance('Mark en route')
  expect(await screen.findByLabelText('Pickup location')).toBeTruthy()
})

test('map-only GPS shows the driver through arrival, follows the next target and never publishes a fix', async () => {
  const permission = { granted: true } as Location.LocationPermissionResponse
  jest.mocked(Location.getForegroundPermissionsAsync).mockResolvedValueOnce(permission)
  const remove = jest.fn()
  jest.mocked(Location.watchPositionAsync).mockImplementationOnce(async (_, onPosition) => {
    onPosition({
      coords: { latitude: 53.5376, longitude: -113.5042 },
      timestamp: Date.now(),
    } as Location.LocationObject)
    return { remove }
  })
  const calls = await board()
  expect(Location.getForegroundPermissionsAsync).not.toHaveBeenCalled()
  await press('Northview Centre')
  await layoutMap()
  const directions = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined)
  await button('Go to Google Maps')
  expect(directions).toHaveBeenLastCalledWith('https://www.google.com/maps/dir/?api=1&destination=53.5436%2C-113.4896&travelmode=driving&dir_action=navigate')
  expect(await screen.findByLabelText('Your location')).toBeTruthy()
  expect(screen.getByLabelText('Pickup location')).toBeTruthy()
  expect(Location.requestForegroundPermissionsAsync).not.toHaveBeenCalled()
  await advance('Mark en route')
  await advance('Mark arrived')
  expect(screen.getByLabelText('Pickup location')).toBeTruthy()
  expect(screen.queryByLabelText('Drop-off location')).toBeNull()
  await button('Go to Google Maps')
  expect(directions).toHaveBeenLastCalledWith('https://www.google.com/maps/dir/?api=1&destination=53.5436%2C-113.4896&travelmode=driving&dir_action=navigate')
  await advance('Start trip')
  expect(await screen.findByLabelText('Drop-off location')).toBeTruthy()
  expect(screen.queryByLabelText('Pickup location')).toBeNull()
  await button('Go to Google Maps')
  expect(directions).toHaveBeenLastCalledWith('https://www.google.com/maps/dir/?api=1&destination=53.5211%2C-113.5291&travelmode=driving&dir_action=navigate')
  expect(screen.getByLabelText('Your location')).toBeTruthy()
  await back()
  expect(remove).toHaveBeenCalledTimes(1)
  for (const [path, options] of calls.mock.calls) {
    if (!path.endsWith('/presence')) continue
    const body = JSON.parse(String(options.body))
    expect(body.clearLocation).toBe(true)
    expect(body.location).toBeUndefined()
    expect(body.rememberLocation).toBeUndefined()
  }
})

test('an address without coordinates offers directions but never starts a location watch', async () => {
  await board((work) => {
    delete work.mine[0].pickupPoint
  })
  await press('Northview Centre')
  expect(await screen.findByLabelText('Go to Google Maps')).toBeTruthy()
  expect(screen.queryByLabelText('Recenter map')).toBeNull()
  expect(Location.getForegroundPermissionsAsync).not.toHaveBeenCalled()
  expect(Location.watchPositionAsync).not.toHaveBeenCalled()
})

const south = 'Southgate Centre, 111 Street Northwest, Edmonton, AB'
const north = 'Northgate Centre, 137 Avenue Northwest, Edmonton, AB'

test.each([
  [south, 'south', north, 'north'],
  [north, 'north', south, 'south'],
])('Google-linked pickup %s stays readable and opens the selected place until Start trip', async (pickup, from, destination, to) => {
  const open = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined)
  const calls = await board((work) => {
    const ride = work.mine[0]
    delete ride.pickupPoint
    delete ride.destinationPoint
    Object.assign(ride, {
      pickup, pickupPlaceId: from, destination, destinationPlaceId: to,
      // Even during a rolling update, obsolete street matches must be ignored.
      localPins: [{ index: 1, point: { latitude: 53.52, longitude: -113.62 } }],
      distanceMeters: 0, durationMinutes: 0,
    })
  })
  await press(pickup)
  expect(open).not.toHaveBeenCalled()
  // The drawer reveals its content after the native viewport has been measured.
  await fireEvent(screen.getByTestId('ride-viewport'), 'layout', {
    nativeEvent: { layout: { x: 0, y: 0, width: 390, height: 560 } },
  })
  await button('Show ride details')
  const details = within(screen.getByTestId('ride-viewport'))
  expect(await details.findByText('No saved distance or duration')).toBeTruthy()
  expect(details.getByText(pickup)).toBeTruthy()
  expect(details.getByText(destination)).toBeTruthy()
  await button('Hide ride details')
  async function check(label: string, id: string) {
    expect(screen.getAllByText(label).length).toBeGreaterThan(0)
    expect(screen.queryByLabelText('Local trip map')).toBeNull()
    await button('View pin in Google Maps')
    expect(open).toHaveBeenLastCalledWith('https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(label) + '&query_place_id=' + id)
    await button('Go to Google Maps')
    expect(open).toHaveBeenLastCalledWith('https://www.google.com/maps/dir/?api=1&destination=' + encodeURIComponent(label) + '&destination_place_id=' + id + '&travelmode=driving&dir_action=navigate')
  }
  await check(pickup, from)
  await advance('Mark en route')
  await check(pickup, from)
  await advance('Mark arrived')
  await check(pickup, from)
  await advance('Start trip')
  await check(destination, to)
  expect(Location.watchPositionAsync).not.toHaveBeenCalled()
  expect(calls.mock.calls.some(([path]) => /route|directions|streets|places/.test(path))).toBe(false)
})

test('a linked place stays off the offline grid even if an older payload also supplies coordinates or a hint', async () => {
  const open = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined)
  await board((work) => {
    const ride = work.mine[0]
    ride.pickupPoint = { latitude: 53.52, longitude: -113.47 }
    ride.pickupPlaceId = 'linked_pickup'
    delete ride.destinationPoint
    ride.destinationPlaceId = 'linked_dropoff'
    ride.importedDestinationHint = { latitude: 53.55, longitude: -113.42 }
  })
  await press('Northview Centre')
  expect(screen.queryByLabelText('Local trip map')).toBeNull()
  await button('View pin in Google Maps')
  expect(open).toHaveBeenLastCalledWith('https://www.google.com/maps/search/?api=1&query=Northview%20Centre&query_place_id=linked_pickup')
  await advance('Mark en route')
  await advance('Mark arrived')
  await advance('Start trip')
  expect(screen.queryByLabelText('Local trip map')).toBeNull()
  await button('View pin in Google Maps')
  expect(open).toHaveBeenLastCalledWith('https://www.google.com/maps/search/?api=1&query=Westlake%20Clinic&query_place_id=linked_dropoff')
  expect(Location.watchPositionAsync).not.toHaveBeenCalled()
})

test('an intermediate pin uses its API coordinates ahead of a drop-off hint', async () => {
  const open = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined)
  await board((work) => {
    const ride = work.mine[0]
    delete ride.pickupPoint
    delete ride.destinationPoint
    ride.stops = [{ address: 'Example stop', point: { latitude: 53.54, longitude: -113.5 } }]
    ride.importedDestinationHint = { latitude: 53.55, longitude: -113.42 }
  })
  await press('Northview Centre')
  expect(screen.queryByLabelText('Local trip map')).toBeNull()
  await advance('Mark en route')
  await advance('Mark arrived')
  await advance('Start trip')
  await layoutMap()
  expect(await screen.findByLabelText('Stop 1 location')).toBeTruthy()
  await button('Go to Google Maps')
  expect(open).toHaveBeenLastCalledWith('https://www.google.com/maps/dir/?api=1&destination=53.54%2C-113.5&travelmode=driving&dir_action=navigate')
})

test('an imported drop-off hint previews only the final stop and never changes the navigation destination', async () => {
  const open = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined)
  await board((work) => {
    const ride = work.mine[0]
    delete ride.pickupPoint
    delete ride.destinationPoint
    ride.importedDestinationHint = { latitude: 53.55, longitude: -113.42 }
  })
  await press('Northview Centre')
  expect(screen.queryByLabelText('Local trip map')).toBeNull()
  await advance('Mark en route')
  await advance('Mark arrived')
  await advance('Start trip')
  await layoutMap()
  expect(await screen.findByLabelText('Drop-off location')).toBeTruthy()
  await button('Go to Google Maps')
  expect(open).toHaveBeenLastCalledWith('https://www.google.com/maps/dir/?api=1&destination=Westlake%20Clinic&travelmode=driving&dir_action=navigate')
})

const camera = jest.requireMock('react-native-maps').camera
const southPin = { latitude: 53.48, longitude: -113.52 }
const northPin = { latitude: 53.60, longitude: -113.49 }

function androidMap() {
  jest.replaceProperty(Platform, 'OS', 'android')
  jest.replaceProperty(jest.requireMock('expo-constants'), 'expoConfig', {
    version: '0.4.4', extra: { waygonMaps: { android: true } },
  })
}

function linked(work: Work, reverse = false) {
  const fetchedAt = new Date(Date.now() - 90_000).toISOString()
  Object.assign(work.mine[0], {
    pickup: reverse ? north : south, pickupPlaceId: reverse ? 'north' : 'south',
    destination: reverse ? south : north, destinationPlaceId: reverse ? 'south' : 'north',
    // Mixed older payloads can have independent pins. These cannot override a linked place.
    pickupPoint: { latitude: 53, longitude: -114 },
    destinationPoint: { latitude: 53, longitude: -113 },
    googlePlacePoints: [
      { placeId: 'north', ...northPin, fetchedAt },
      { placeId: 'south', ...southPin, fetchedAt },
    ],
  })
}

async function measureGoogleMap(height = 420) {
  await fireEvent(await screen.findByLabelText('Google trip map'), 'layout', {
    nativeEvent: { layout: { x: 0, y: 0, width: 390, height } },
  })
}

test.each([false, true])('one Android map follows the selected pickup through arrival and the drop-off after start (reverse %s)', async (reverse) => {
  androidMap()
  const open = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined)
  const remove = jest.fn()
  let emit!: (sample: Location.LocationObject) => void
  jest.mocked(Location.getForegroundPermissionsAsync).mockResolvedValueOnce({ granted: true } as Location.LocationPermissionResponse)
  jest.mocked(Location.watchPositionAsync).mockImplementationOnce(async (_, receive) => {
    emit = receive
    return { remove }
  })
  const calls = await board((work) => linked(work, reverse))
  expect(camera.mounted).not.toHaveBeenCalled()
  await press(reverse ? north : south)
  const map = await screen.findByTestId('native-map')
  expect(map.props).toMatchObject({
    provider: 'google', showsUserLocation: false, showsMyLocationButton: false, toolbarEnabled: false,
  })
  expect(map.props.googleMapId).toBeUndefined()
  expect(screen.queryByLabelText('Local trip map')).toBeNull()
  expect(screen.getByTestId('native-target').props.coordinate).toEqual(reverse ? northPin : southPin)
  expect(screen.queryByTestId('native-driver')).toBeNull()
  await fireEvent(map, 'mapReady')
  expect(camera.setCamera).not.toHaveBeenCalled()
  await measureGoogleMap()
  expect(camera.setCamera).toHaveBeenCalledTimes(1)

  const timestamp = Date.now()
  for (let n = 0; n < 6; n++) {
    const coords = { latitude: 53.51 + n / 1000, longitude: -113.49 }
    await act(async () => emit({ coords, timestamp: timestamp + n } as Location.LocationObject))
    expect(screen.getByTestId('native-driver').props.coordinate).toEqual(coords)
  }
  expect(camera.fitToCoordinates).toHaveBeenCalledTimes(1)
  await fireEvent(map, 'regionChangeStart', {}, { isGesture: true })
  await measureGoogleMap(160)
  await measureGoogleMap()
  await button('Show ride details')
  await button('Hide ride details')
  await button('Refresh')
  await advance('Mark en route')
  await advance('Mark arrived')
  expect(camera.fitToCoordinates).toHaveBeenCalledTimes(1)
  expect(screen.getByTestId('native-target').props.coordinate).toEqual(reverse ? northPin : southPin)
  await button('Go to Google Maps')
  expect(open).toHaveBeenLastCalledWith('https://www.google.com/maps/dir/?api=1&destination=' +
    encodeURIComponent(reverse ? north : south) + '&destination_place_id=' + (reverse ? 'north' : 'south') +
    '&travelmode=driving&dir_action=navigate')
  await advance('Start trip')
  expect(camera.fitToCoordinates).toHaveBeenCalledTimes(2)
  expect(screen.getByTestId('native-target').props.coordinate).toEqual(reverse ? southPin : northPin)
  await button('Recenter map')
  expect(camera.fitToCoordinates).toHaveBeenCalledTimes(3)
  await button('View pin in Google Maps')
  expect(open).toHaveBeenLastCalledWith('https://www.google.com/maps/search/?api=1&query=' +
    encodeURIComponent(reverse ? south : north) + '&query_place_id=' + (reverse ? 'south' : 'north'))
  await button('Go to Google Maps')
  expect(open).toHaveBeenLastCalledWith('https://www.google.com/maps/dir/?api=1&destination=' +
    encodeURIComponent(reverse ? south : north) + '&destination_place_id=' + (reverse ? 'south' : 'north') +
    '&travelmode=driving&dir_action=navigate')
  expect(camera.mounted).toHaveBeenCalledTimes(1)
  expect(Location.watchPositionAsync).toHaveBeenCalledTimes(1)
  await advance('Complete trip')
  expect(camera.removed).toHaveBeenCalledTimes(1)
  expect(remove).toHaveBeenCalledTimes(1)
  expect(screen.queryByTestId('native-target')).toBeNull()
  expect(screen.queryByLabelText('Go to Google Maps')).toBeNull()
  for (const [path, options] of calls.mock.calls) {
    expect(path).not.toMatch(/route|directions|streets|places|geocod/i)
    expect(String(options.body)).not.toMatch(/googlePlacePoints|fetchedAt|latitude|longitude|rememberLocation/)
  }
})

test('the map uses each unfinished stop by ID, handles edits without GPS and releases on cancellation', async () => {
  androidMap()
  const open = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined)
  let phase = 0
  const a = { latitude: 53.512, longitude: -113.54 }
  const b = { latitude: 53.58, longitude: -113.55 }
  await board((work) => {
    if (phase === 4) {
      work.mine = []
      work.notices = [{ id: 'void', rideId: 'RES-OW1001', kind: 'canceled' }]
      return
    }
    linked(work)
    const ride = work.mine[0]
    ride.progress = 'in_progress'
    ride.stops = [{ address: 'First gate', placeId: 'one' }, { address: 'Second gate', placeId: 'two' }]
    ride.stopsDone = phase < 2 ? phase : phase - 1
    const fetchedAt = new Date(Date.now() - 60_000).toISOString()
    ride.googlePlacePoints!.unshift({ ...b, fetchedAt, placeId: 'two' }, { ...a, fetchedAt, placeId: 'one' })
    if (phase === 2) ride.stops[1] = { address: 'Corrected gate', placeId: 'three' }
  })
  await press(south)
  await measureGoogleMap()
  expect(camera.setCamera).not.toHaveBeenCalled()
  await fireEvent(screen.getByTestId('native-map'), 'mapReady')
  expect(camera.setCamera).toHaveBeenCalledTimes(1)
  expect(screen.getByTestId('native-target').props.coordinate).toEqual(a)
  await button('Show my location')
  expect(await screen.findByLabelText('Location settings')).toBeTruthy()
  expect(screen.queryByTestId('native-driver')).toBeNull()
  phase = 1
  await button('Refresh')
  expect(screen.getByTestId('native-target').props.coordinate).toEqual(b)
  expect(camera.mounted).toHaveBeenCalledTimes(1)
  await button('Go to Google Maps')
  expect(open).toHaveBeenLastCalledWith('https://www.google.com/maps/dir/?api=1&destination=Second%20gate&destination_place_id=two&travelmode=driving&dir_action=navigate')
  phase = 2
  await button('Refresh')
  expect(screen.queryByTestId('native-map')).toBeNull()
  expect(screen.queryByLabelText('Local trip map')).toBeNull()
  expect(await screen.findByText('Corrected gate')).toBeTruthy()
  phase = 3
  await button('Refresh')
  expect(screen.getByTestId('native-target').props.coordinate).toEqual(northPin)
  phase = 4
  await button('Refresh')
  expect(screen.queryByTestId('native-map')).toBeNull()
  expect(screen.queryByLabelText('Ride options')).toBeNull()
  expect(Location.watchPositionAsync).not.toHaveBeenCalled()
})

test('an iPhone never puts a linked Google coordinate on its local map', async () => {
  jest.replaceProperty(Platform, 'OS', 'ios')
  await board((work) => linked(work))
  await press(south)
  expect(screen.queryByTestId('native-map')).toBeNull()
  expect(screen.queryByLabelText('Local trip map')).toBeNull()
  expect(await screen.findByLabelText('View pin in Google Maps')).toBeTruthy()
  expect(Location.getForegroundPermissionsAsync).not.toHaveBeenCalled()
})

test('a late fix respects a manual pan, a shared coordinate recenters safely, and expired pins release GPS', async () => {
  androidMap()
  jest.useFakeTimers()
  const remove = jest.fn()
  let receive!: (sample: Location.LocationObject) => void
  jest.mocked(Location.getForegroundPermissionsAsync).mockResolvedValueOnce({ granted: true } as Location.LocationPermissionResponse)
  jest.mocked(Location.watchPositionAsync).mockImplementationOnce(async (_, update) => {
    receive = update
    return { remove }
  })
  try {
    const fetchedAt = new Date(Date.now() - 28 * 86_400_000 + 5000).toISOString()
    await board((work) => {
      linked(work)
      work.mine[0].googlePlacePoints!.find((p) => p.placeId === 'south')!.fetchedAt = fetchedAt
    })
    await press(south)
    const map = await screen.findByTestId('native-map')
    await measureGoogleMap()
    await fireEvent(map, 'mapReady')
    await fireEvent(map, 'regionChangeStart', {}, { isGesture: true })
    const timestamp = Date.now()
    await act(async () => receive({ coords: northPin, timestamp } as Location.LocationObject))
    expect(screen.getByTestId('native-driver').props.coordinate).toEqual(northPin)
    expect(camera.fitToCoordinates).not.toHaveBeenCalled()
    await act(async () => receive({ coords: southPin, timestamp: timestamp + 1 } as Location.LocationObject))
    await button('Recenter map')
    expect(camera.setCamera).toHaveBeenLastCalledWith({ center: southPin, zoom: 17 })
    expect(screen.getByTestId('native-driver').props.coordinate).toEqual(southPin)
    expect(screen.getByTestId('native-target').props.coordinate).toEqual(southPin)
    await act(async () => jest.advanceTimersByTimeAsync(5000))
    expect(screen.queryByTestId('native-map')).toBeNull()
    expect(screen.queryByLabelText('Local trip map')).toBeNull()
    expect(screen.getByLabelText('Go to Google Maps')).toBeTruthy()
    expect(remove).toHaveBeenCalledTimes(1)
  } finally {
    jest.useRealTimers()
  }
})

test('the native preview accepts independent pins and closes when a terminal row replaces the assignment', async () => {
  androidMap()
  let canceled = false
  await board((work) => {
    if (canceled) Object.assign(work.mine[0], { progress: 'canceled', billing: 'void' })
  })
  await press('Northview Centre')
  expect(screen.getByTestId('native-target').props.coordinate).toEqual({ latitude: 53.5436, longitude: -113.4896 })
  expect(screen.queryByLabelText('View pin in Google Maps')).toBeNull()
  canceled = true
  await button('Refresh')
  expect(screen.queryByTestId('native-map')).toBeNull()
  expect(screen.queryByLabelText('Ride options')).toBeNull()
  expect(camera.removed).toHaveBeenCalledTimes(1)
})
