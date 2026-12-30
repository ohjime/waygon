import assert from 'node:assert/strict'
import test from 'node:test'
import {
  currentPlacePoint, matchedParts, partialPlace, placeIds, tripPosition, withLegacyLandmarks,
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
    location: undefined as { toJSON: () => { lat: number; lng: number } } | undefined,
    formattedAddress: '123 Cedar Avenue, Edmonton, AB, Canada',
    async fetchFields({ fields }: { fields: string[] }) {
      details++
      requests.push(fields)
      this.location = { toJSON: () => ({ lat: 53.5, lng: -113.5 }) }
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
  const label = 'Clinic, Cedar Avenue, Edmonton, AB'
  assert.equal(s.label, label)
  assert.deepEqual(s.stop, { placeId: 'example', address: label })
  s.choose()
  await Promise.all([maps.point('example'), maps.point('example')])
  assert.equal(predictions, 1)
  assert.equal(details, 1)
  assert.deepEqual(requests, [['location']])
  assert.equal(s.stop.address, label, 'a different formattedAddress must not replace the selection')
  assert.deepEqual(
    (await maps.points(['example', 'other'])).map((p) => [p.placeId, p.latitude, p.longitude]),
    [['example', 53.5, -113.5]],
  )
  await maps.autocomplete()('Cli')
  assert.equal(tokens.size, 2)
  maps.clearPlaces()
  assert.equal(maps.label('example'), undefined)
  assert.deepEqual(await maps.points(['example']), [])
  const saved = { placeId: 'example', latitude: 53.55, longitude: -113.51, fetchedAt: new Date(Date.now() - 86_400_000).toISOString() }
  maps.reusePoints([saved])
  s.choose()
  assert.deepEqual(await maps.points(['example']), [saved])
  assert.equal(predictions, 1, 'Reselecting a stored pin must not request or renew the position')
  maps.clearPlaces()
  maps.reusePoints([{ ...saved, fetchedAt: new Date(Date.now() - 29 * 86_400_000).toISOString() }])
  assert.deepEqual(await maps.points(['example']), [])
})

test('a selection with an available position needs no additional request', async () => {
  let requests = 0
  const library = {
    AutocompleteSessionToken: class {},
    AutocompleteSuggestion: {
      async fetchAutocompleteSuggestions() {
        return {
          suggestions: [{
            placePrediction: {
              placeId: 'available',
              text: { text: 'Sample Centre, Main Street, Edmonton, AB' },
              toPlace: () => ({
                location: { toJSON: () => ({ lat: 53.544, lng: -113.494 }) },
                fetchFields: async () => { requests++ },
              }),
            },
          }],
        }
      },
    },
  }
  const maps = googlePlaces(async () => library as unknown as google.maps.PlacesLibrary, { lat: 53, lng: -113 })
  const [suggestion] = await maps.autocomplete()('Sample')
  suggestion.choose()
  const point = await maps.point('available')
  assert(point)
  assert.equal(point.latitude, 53.544)
  assert.equal(point.longitude, -113.494)
  assert.equal(requests, 0)
  assert.deepEqual(await maps.points(['available']), [point])
})

test('pins and directions take only fresh coordinates for the selected ID', () => {
  const now = Date.now()
  const age = 28 * 86_400_000
  const pin = { latitude: 53.54, longitude: -113.45 }
  const linked = { placeId: 'site' }
  const point = { ...linked, ...pin, fetchedAt: new Date(now).toISOString() }
  assert(currentPlacePoint(point, now + age - 1))
  assert(!currentPlacePoint(point, now + age))
  assert(!currentPlacePoint(point, now - 300_001))
  assert.deepEqual(tripPosition(linked, [point]), pin)
  assert.equal(tripPosition(pin, [point]), pin)
  for (const invalid of [
    { placeId: 'other' }, { fetchedAt: new Date(now - age).toISOString() },
    { fetchedAt: 'bad date' }, { latitude: NaN }, { latitude: -91 }, { longitude: 181 },
  ]) {
    assert.equal(tripPosition(linked, [{ ...point, ...invalid }]), linked)
  }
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

test('a failed coordinate request preserves the exact selected address and place ID', async () => {
  const addresses = [
    'Southgate Centre, 111 Street Northwest, Edmonton, AB, Canada',
    '1234 Sample St NW, Edmonton, AB',
    'Unit 27 – 55 Rue de Montréal, Québec, QC G1A 0A2, Canada',
    'Example station',
  ]
  const library = {
    AutocompleteSessionToken: class {},
    AutocompleteSuggestion: {
      async fetchAutocompleteSuggestions() {
        return { suggestions: addresses.map((text, i) => ({placePrediction: {
          placeId: 'place_' + i,
          types: [i ? 'street_address' : 'establishment'],
          text: { text },
          mainText: {text: text.split(',')[0]},
          secondaryText: {text: 'Stale structured description'},
          toPlace: () => ({fetchFields: async () => { throw Error('No coordinates') }}),
        }})) }
      },
    },
  }
  const maps = googlePlaces(async () => library as unknown as google.maps.PlacesLibrary, { lat: 53, lng: -113 })
  const suggestions = await maps.autocomplete()('South')
  for (const [i, suggestion] of suggestions.entries()) {
    const stop = { placeId: 'place_' + i, address: addresses[i] }
    assert.equal(suggestion.label, stop.address)
    assert.equal(suggestion.main.text + (suggestion.suffix || '') + (suggestion.secondary?.text ?? ''), stop.address)
    suggestion.choose()
    assert.deepEqual(suggestion.stop, stop)
    assert.deepEqual(await maps.points([stop.placeId]), [])
    assert.deepEqual(suggestion.stop, stop)
  }
})

test('a selected address without commas is complete and does not trigger legacy name lookup', () => {
  const booking = { ...newDraft('2026-12-31T23:49:59-07:00').booking, pickup:'Example station', pickupPlaceId:'id', landmarkIds:[] }
  assert.equal(withLegacyLandmarks(booking), booking)
  assert(partialPlace('Southgate…') && partialPlace('North...') && partialPlace('Saved map pin'))
  assert(!partialPlace(booking.pickup))
})

test('return trips keep the selected addresses, stop ordering and pin identities together', () => {
  const draft = newDraft('2026-12-31T23:49:59-07:00')
  const booking = {
    ...draft.booking, pickup: 'West station', pickupPlaceId: 'west',
    destination: 'East station', destinationPlaceId: 'east',
    stops: [{address:'Red',placeId:'a'},{address:'Blue',placeId:'b'}],
    landmarkIds: [],
  }
  const reversed = repeatBooking({ ...draft, booking }, true).booking
  assert.equal(reversed.pickup, booking.destination)
  assert.equal(reversed.destination, booking.pickup)
  assert.deepEqual(reversed.stops, [...booking.stops].reverse())
  assert.deepEqual(placeIds(reversed), ['east','b','a','west'])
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
      location?: { toJSON: () => { lat: number; lng: number } }
      async fetchFields({ fields }: { fields: string[] }) {
        requests.push(fields)
        this.location = { toJSON: () => ({ lat: 53.5, lng: -113.5 }) }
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
