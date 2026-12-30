import assert from 'node:assert/strict'
import test from 'node:test'
import {
  bookingAddresses, driverAddress, fillDriverAddress, localVenue,
  matchedParts, partialPlace, placeIds, withLegacyLandmarks,
} from '../src/core/models/places.ts'
import { googlePlaces } from '../src/core/clients/googlePlaces.ts'
import {
  newDraft,
  patchBooking,
  repeatBooking,
  reservationChange,
  sameDraft,
} from '../src/features/rides/format.ts'

const bold = (text: string, query: string) =>
  matchedParts({ text }, query)
    .filter((p) => p.bold)
    .map((p) => p.text)

test('legacy links resolve abbreviated locations without geocoding text or changing a civic address', () => {
  const booking = {
    ...newDraft('2026-12-31T23:49:59-07:00').booking,
    pickup: '1 Sample Avenue, Edmonton, AB',
    pickupPlaceId: 'street',
    destination: 'west',
    destinationPlaceId: 'mall',
    stops: [{ address: 'North Ga', placeId: 'clinic' }, { address: 'Operator note' }],
  }
  const linked = withLegacyLandmarks(booking)
  assert.deepEqual(linked.landmarkIds, ['clinic', 'mall'])
  assert.equal(linked.destination, booking.destination)
  assert.equal(withLegacyLandmarks(linked), linked)
  const freeText = { ...booking, stops: undefined, destinationPlaceId: undefined }
  assert.equal(withLegacyLandmarks(freeText), freeText)
})

test('address matches cover interior words, numeric substrings, accents and Google character ranges', () => {
  assert.deepEqual(bold('Sample Clinic at Northgate Centre', 'North Ga'), ['Northga'])
  assert.deepEqual(bold('Suite 7027, 7027 Cedar Street', '7027'), ['7027', '7027'])
  assert.deepEqual(bold('Rue de Montréal', 'montre'), ['Montré'])
  assert.deepEqual(bold('West Edmonton', 'South'), [])
  assert.deepEqual(bold('The North Gate', 'northga'), ['North Ga'])
  const parts = matchedParts(
    {
      text: '🚐 42 Main St',
      matches: [
        { startOffset: 2, endOffset: 4 },
        { startOffset: 5, endOffset: 9 },
      ],
    },
    'main',
  )
  assert.deepEqual(
    parts.filter((p) => p.bold).map((p) => p.text),
    ['42', 'Main'],
  )
  assert.equal(parts.map((p) => p.text).join(''), '🚐 42 Main St')
})

test('only the selected prediction requests details and repeated lookups share work', async () => {
  const tokens = new Set<unknown>()
  let predictions = 0,
    details = 0
  const requests: string[][] = []
  const place = {
    location: { toJSON: () => ({ lat: 53.5, lng: -113.5 }) },
    formattedAddress: '123 Cedar Avenue, Edmonton, AB, Canada',
    async fetchFields({ fields }: { fields: string[] }) {
      details++
      requests.push(fields)
    },
  }
  const library = {
    AutocompleteSessionToken: class {},
    AutocompleteSuggestion: {
      async fetchAutocompleteSuggestions({ sessionToken }: { sessionToken: unknown }) {
        tokens.add(sessionToken)
        return {
          suggestions: [
            {
              placePrediction: {
                placeId: 'example',
                types: ['establishment'],
                text: { text: 'Clinic, Cedar Avenue, Edmonton, AB' },
                mainText: { text: 'Clinic' },
                secondaryText: { text: 'Cedar Avenue, Edmonton, AB' },
                toPlace: () => {
                  predictions++
                  return place
                },
              },
            },
          ],
        }
      },
    },
  }
  const maps = googlePlaces(async () => library as unknown as google.maps.PlacesLibrary, {
    lat: 53.5,
    lng: -113.5,
  })
  const search = maps.autocomplete()
  await search('Cli')
  const [s] = await search('Clin')
  assert.equal(tokens.size, 1)
  assert.equal(predictions, 0)
  assert.equal(details, 0)
  assert.deepEqual(s.stop, { placeId: 'example', address: '' })
  const searches: string[] = []
  const address = 'Clinic, 123 Cedar Avenue, Edmonton, AB, Canada'
  s.choose(async name => {
    searches.push(name)
    return [{ name: 'Clinic', address }]
  })
  assert.equal(maps.label('example'), 'Clinic, Cedar Avenue, Edmonton, AB, Canada')
  await Promise.all([maps.point('example'), maps.landmark('example')])
  assert.equal(predictions, 1)
  assert.equal(details, 1)
  assert.deepEqual(requests, [['location', 'formattedAddress']])
  assert.equal(maps.label('example'), 'Clinic, 123 Cedar Avenue, Edmonton, AB, Canada')
  assert.equal(await maps.driverAddress('example'), address)
  assert.deepEqual(searches, ['Clinic'])
  assert.deepEqual(
    (await maps.points(['example', 'other'])).map((p) => [p.placeId, p.latitude, p.longitude]),
    [['example', 53.5, -113.5]],
  )
  await maps.autocomplete()('Cli')
  assert.equal(tokens.size, 2)
  maps.clearPlaces()
  assert.equal(maps.label('example'), undefined)
  assert.equal(maps.driverAddress('example'), undefined)
  assert.deepEqual(await maps.points(['example']), [])
})

test('visible cells and an open booking share a single live lookup and ignore unmounted readers', async () => {
  const requests: string[][] = []
  const library = {
    Place: class {
      displayName = 'Sample Hall'
      formattedAddress = '123 Sample Road, Edmonton, AB, Canada'
      location = { toJSON: () => ({ lat: 53.5, lng: -113.5 }) }
      async fetchFields({ fields }: { fields: string[] }) {
        requests.push(fields)
      }
    },
  }
  const maps = googlePlaces(async () => library as unknown as google.maps.PlacesLibrary, { lat: 53, lng: -113 })
  const labels: (string | undefined)[] = []
  const leave = maps.showLandmark('hall', (label) => labels.push(label))
  const close = maps.showLandmark('hall', (label) => labels.push(label))
  leave()
  const label = await maps.landmark('hall')
  assert.equal(label, 'Sample Hall, 123 Sample Road, Edmonton, AB, Canada')
  assert.deepEqual(labels, [label])
  assert.deepEqual(requests, [['location', 'displayName', 'formattedAddress']])
  assert.equal((await maps.points(['hall'])).length, 1)
  maps.clearPlaces()
  assert.equal(maps.label('hall'), label)
  close()
  assert.equal(maps.label('hall'), undefined)
})

test('a restored itinerary clears dirty state and dropped links cannot follow a replacement address', () => {
  const original = newDraft('2026-12-31T23:49:59-07:00')
  const booking = {
    ...original.booking,
    pickup: 'Station',
    pickupPlaceId: 'a',
    destination: 'West',
    destinationPlaceId: 'b',
    stops: [{ address: 'Via', placeId: 'a' }],
    landmarkIds: ['a', 'b'],
    distanceMeters: 5500,
    durationMinutes: 18,
  }
  const saved = { ...original, booking }
  const changed = reservationChange(
    booking,
    { pickup: 'Other', pickupPlaceId: undefined, distanceMeters: undefined, durationMinutes: undefined },
    booking,
  )
  assert(!sameDraft({ ...saved, booking: changed }, saved))
  assert.deepEqual(placeIds(changed), ['a', 'b'])
  assert.deepEqual(patchBooking(changed, { stops: [] }).landmarkIds, ['b'])
  assert.deepEqual(patchBooking(booking, { pickupPlaceId: 'b', destinationPlaceId: 'a' }).landmarkIds, [
    'a',
    'b',
  ])
  const restored = reservationChange(changed, { pickup: booking.pickup, pickupPlaceId: 'a' }, booking)
  assert(sameDraft({ ...saved, booking: restored }, saved))
  assert(
    sameDraft({ ...saved, booking: { ...booking, driverNotes: '', hourly: false, surcharges: [] } }, saved),
  )
  assert(!sameDraft({ ...saved, driverId: 'D1' }, saved))
  assert(!sameDraft({ ...saved, booking: { ...booking, passengers: 2 } }, saved))
  assert.deepEqual(repeatBooking(saved, true).booking.landmarkIds, ['a', 'b'])
})

test('public venue labels require the full name, Edmonton and an unambiguous matching street', () => {
  const mall = { name: 'Sample Centre', address: 'Sample Centre, 123 Birch Avenue Northwest, Edmonton, AB, Canada' }
  const other = { ...mall, address: mall.address.replace('123', '456') }
  const road = 'Birch Ave NW, Edmonton, AB, Canada'
  assert.equal(localVenue(mall.name, road, [mall]), mall.address)
  assert.equal(localVenue(mall.name, road, [mall, other]), undefined)
  assert.equal(localVenue(mall.name, '123 ' + road, [mall, other]), mall.address)
  assert.equal(localVenue('Sample', road, [mall]), undefined)
  assert.equal(localVenue(mall.name, road.replace('Edmonton', 'Calgary'), [mall]), undefined)
  assert.equal(localVenue(mall.name, road.replace('Birch', 'Elm'), [mall]), undefined)
  assert.equal(localVenue(mall.name, road, [mall, ...Array(15).fill({address:'Unrelated'})]), undefined)
  assert.equal(localVenue(mall.name, '12 3 Birch Ave NW, Edmonton, AB', [mall]), undefined)
})

test('the selected name and numbered details resolve the right site even when a prefix cannot', async () => {
  const name = 'North Sample'
  const road = 'Birch Ave NW, Edmonton, AB, Canada'
  const second = { name, address: name + ', 456 Birch Avenue Northwest, Edmonton, AB, Canada' }
  const venues = [{ ...second, address: second.address.replace('456', '123') }, second]
  const lookup = async (query: string) => query === name ? venues : []
  assert.equal(await driverAddress(name, road, Promise.resolve('456 Birch Ave NW, Edmonton, AB T1A 1A1, Canada'), lookup), second.address)
  assert.equal(await driverAddress(name, road, Promise.resolve(undefined), lookup), undefined)
  assert.equal(await driverAddress(name, road, Promise.resolve('789 ' + road), lookup), undefined)
  assert.equal(await driverAddress(name, road, Promise.resolve('456 Birch Ave NW, Calgary, AB'), lookup), undefined)
  assert.equal(await driverAddress(name, road, Promise.resolve(undefined), async () => [second]), second.address)
  assert.equal(await driverAddress(name, road, Promise.resolve(undefined), async () => { throw Error('offline') }), undefined)
})

test('a public civic address can stand on its own without copying provider text or guessing a number', async () => {
  const address = '123 Cedar Avenue Northwest'
  const lookup = async () => [{ address }, { address: '1230 Cedar Avenue Northwest' }]
  const match = (road: string) => driverAddress('Example', '', Promise.resolve(road + ', Edmonton, AB'), lookup)
  assert.equal(await match('123 Cedar Ave NW'), address + ', Edmonton, AB, Canada')
  assert.equal(await match('Cedar Ave NW'), undefined)
  assert.equal(await match('12 Cedar Ave NW'), undefined)
  assert.equal(await match('123 Cedar Ave SW'), undefined)
})

test('an immediate save joins both selections and late addresses cannot overwrite a moved or edited stop', async () => {
  const booking = {
    ...newDraft('2026-12-31T23:49:59-07:00').booking,
    pickup: '', pickupPlaceId: 'south', destination: '', destinationPlaceId: 'north',
    stops: [{ address: '', placeId: 'south' }, { address: 'Manual address', placeId: 'other' }],
    landmarkIds: ['north', 'other', 'south'],
  }
  const first = 'South Example, 123 Birch Ave NW, Edmonton, AB, Canada'
  const last = 'North Example, 456 Cedar Ave NW, Edmonton, AB, Canada'
  let finish!: (address: string) => void
  const pending = new Promise<string>(done => { finish = done })
  const saved = bookingAddresses(booking, id => id === 'south' ? pending : Promise.resolve(last))
  const swapped = repeatBooking({ driverId: '', booking }, true).booking
  const moved = fillDriverAddress(swapped, 'south', first)
  assert.equal(moved.destination, first)
  assert.equal(moved.stops?.[1].address, first)
  assert.equal(moved.pickup, '')
  const manual = { ...booking, destination: 'My own address' }
  assert.equal(fillDriverAddress(manual, 'north', last), manual)
  const removed = { ...booking, destinationPlaceId: undefined }
  assert.equal(fillDriverAddress(removed, 'north', last), removed)
  finish(first)
  const result = await saved
  assert.equal(result?.pickup, first)
  assert.equal(result?.destination, last)
  assert.equal(result?.stops?.[0].address, first)
  assert.deepEqual(result?.landmarkIds, ['other'])
  assert.equal(booking.pickup, '')
  assert.equal(await bookingAddresses(booking, () => Promise.resolve(undefined)), undefined)
  assert(partialPlace('Southgate…') && partialPlace('North...') && partialPlace('Saved map pin'))
  assert(!partialPlace(first))
})

test('a pin lookup does not suppress a later landmark label', async () => {
  const requests: string[][] = []
  let release = () => {}
  let signal = () => {}
  const started = new Promise<void>(done => { signal = done })
  const library = {
    Place: class {
      displayName = 'Example Mall'
      formattedAddress = '123 Example Street, Edmonton, AB, Canada'
      location = { toJSON: () => ({ lat: 53.5, lng: -113.5 }) }
      async fetchFields({ fields }: { fields: string[] }) {
        requests.push(fields)
        if (fields.length === 1) {
          signal()
          await new Promise<void>(done => { release = done })
        }
      }
    },
  }
  const maps = googlePlaces(async () => library as unknown as google.maps.PlacesLibrary, { lat: 53, lng: -113 })
  const pin = maps.point('example')
  await started
  const label = maps.landmark('example')
  release()
  assert.equal((await pin)?.latitude, 53.5)
  assert.equal(await label, 'Example Mall, 123 Example Street, Edmonton, AB, Canada')
  assert.deepEqual(requests, [['location'], ['location', 'displayName', 'formattedAddress']])
  requests.length = 0
  const both = await Promise.all([maps.point('second'), maps.landmark('second')])
  assert.equal(both[1], 'Example Mall, 123 Example Street, Edmonton, AB, Canada')
  assert.deepEqual(requests, [['location', 'displayName', 'formattedAddress']])
})
