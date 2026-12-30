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

// The first fetchFields on a prediction's own Place carries the session.
// Reconstructing a Place by ID cannot terminate it.
function placeSessions() {
  const queries: unknown[] = []
  const details: { token: unknown; id: string; fields: string[] }[] = []
  const standalone: { id: string; fields: string[] }[] = []
  let release: () => void = () => {}
  const settings = { delayed: false, fail: false, latitude: 53.5, available: false }
  const library = {
    AutocompleteSessionToken: class {},
    Place: class {
      id: string
      location = { toJSON: () => ({ lat: 53.4, lng: -113.4 }) }
      displayName = 'Clinic'
      formattedAddress = '123 Cedar Avenue'
      constructor({ id }: { id: string }) { this.id = id }
      async fetchFields({ fields }: { fields: string[] }) {
        standalone.push({ id: this.id, fields })
      }
    },
    AutocompleteSuggestion: {
      async fetchAutocompleteSuggestions({ sessionToken }: { sessionToken: unknown }) {
        assert(sessionToken instanceof library.AutocompleteSessionToken)
        queries.push(sessionToken)
        return { suggestions: ['example', 'other'].map((id) => ({
          placePrediction: {
            placeId: id,
            text: { text: 'Clinic, Cedar Avenue, Edmonton, AB' },
            mainText: { text: 'Clinic' },
            secondaryText: { text: 'Cedar Avenue, Edmonton, AB' },
            toPlace() {
              const { delayed, fail, latitude, available } = settings
              const location = { toJSON: () => ({ lat: latitude, lng: -113.5 }) }
              return {
                formattedAddress: '123 Cedar Avenue, Edmonton, AB, Canada',
                location: available ? location : undefined,
                async fetchFields({ fields }: { fields: string[] }) {
                  details.push({ token: sessionToken, id, fields })
                  if (delayed) await new Promise<void>((done) => { release = done })
                  if (fail) throw new Error('Quota exhausted')
                  this.location = location
                },
              }
            },
          },
        })) }
      },
    },
  }
  const maps = googlePlaces(async () => library as unknown as google.maps.PlacesLibrary, { lat: 53.5, lng: -113.5 })
  return { maps, queries, details, standalone, settings, release: () => release() }
}

test('only the chosen prediction terminates its own session once, using location alone', async () => {
  const { maps, queries, details } = placeSessions()
  const { search } = maps.autocomplete()
  await search('Cli')
  const [s, other] = await search('Clin')
  assert.equal(queries.length, 2)
  assert.equal(queries[0], queries[1])
  assert.equal(details.length, 0)
  const label = 'Clinic, Cedar Avenue, Edmonton, AB'
  assert.equal(s.label, label)
  assert.deepEqual(s.stop, { placeId: 'example', address: label })
  s.choose()
  s.choose()
  other.choose()
  await Promise.all([maps.point('example'), maps.point('example')])
  assert.equal(details.length, 1)
  assert.equal(details[0].token, queries[0])
  assert.equal(details[0].id, 'example')
  assert.deepEqual(details[0].fields, ['location'])
  assert.equal(s.stop.address, label, 'a different formattedAddress must not replace the selection')
  assert.deepEqual(
    (await maps.points(['example', 'other'])).map((p) => [p.placeId, p.latitude, p.longitude]),
    [['example', 53.5, -113.5]],
  )
  const [next] = await search('Cli')
  assert.notEqual(queries[2], queries[0])
  next.choose()
  await maps.points(['example'])
  assert.equal(details.length, 2)
  assert.equal(details[1].token, queries[2])
})

test('abandoned, superseded and unmounted searches cannot spend a token or restore a result', async () => {
  const { maps, queries, details } = placeSessions()
  const pickup = maps.autocomplete()
  const destination = maps.autocomplete()
  const [stale] = await pickup.search('Cli')
  const [other] = await destination.search('Cli')
  const [dismissed] = await pickup.search('Clin')
  assert(!stale.choose())
  const changed = new AbortController()
  const superseded = pickup.search('Clinic', changed.signal)
  changed.abort()
  assert.deepEqual(await superseded, [])
  pickup.abandon()
  dismissed.choose()
  const loading = pickup.search('Missing')
  pickup.abandon()
  assert.deepEqual(await loading, [])
  assert.equal(details.length, 0)
  assert.equal(queries.length, 3)
  assert.equal(queries[0], queries[2])
  assert.notEqual(queries[1], queries[0])
  const [fresh] = await pickup.search('Cli')
  assert.equal(new Set(queries).size, 3)
  other.choose()
  fresh.choose()
  assert.equal(details.length, 2)
  assert.equal(details[0].token, queries[1])
  assert.equal(details[1].token, queries[3])
  await maps.points(['example'])
})

test('a timed-out selection cannot retry automatically, replace a retried pin or reuse its token', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const { maps, queries, details, standalone, settings, release } = placeSessions()
  const { search } = maps.autocomplete()
  settings.delayed = true
  const [slow] = await search('Cli')
  slow.choose()
  t.mock.timers.tick(6000)
  assert.deepEqual(await maps.points(['example']), [])
  assert.equal(await maps.point('example'), undefined)
  assert.deepEqual(standalone, [])
  maps.retryMissing(['example'])
  const point = await maps.point('example')
  assert.equal(point?.latitude, 53.4)
  release()
  assert.equal((await maps.point('example'))?.latitude, 53.4)
  assert.deepEqual(standalone, [{ id: 'example', fields: ['location'] }])
  assert.equal(details.length, 1)
  await search('Clini')
  assert.notEqual(queries[0], queries[1])
})

test('a concurrent legacy label read uses an independent Place after the location-only selection', async () => {
  const { maps, queries, details, standalone, settings, release } = placeSessions()
  settings.delayed = true
  const [choice] = await maps.autocomplete().search('Cli')
  choice.choose()
  const legacy = maps.landmark('example')
  release()
  assert.equal(await legacy, 'Clinic, 123 Cedar Avenue')
  assert.equal(details.length, 1)
  assert.equal(details[0].token, queries[0])
  assert.deepEqual(details[0].fields, ['location'])
  assert.deepEqual(standalone, [{ id: 'example', fields: ['displayName', 'formattedAddress'] }])
  assert.equal((await maps.point('example'))?.latitude, 53.5)
  assert.equal(choice.stop.address, 'Clinic, Cedar Avenue, Edmonton, AB')
})

test('a saved pin costs no lookup on open and keeps its original expiry if a new selection fails', async () => {
  const { maps, queries, details, settings } = placeSessions()
  const saved = { placeId: 'example', latitude: 53.55, longitude: -113.51, fetchedAt: new Date(Date.now() - 86_400_000).toISOString() }
  maps.reusePoints([saved])
  assert.deepEqual(await maps.point('example'), saved)
  assert.equal(details.length, 0)
  settings.fail = true
  const { search } = maps.autocomplete()
  const [s] = await search('Cli')
  s.choose()
  assert.deepEqual(await maps.points(['example']), [saved])
  assert.equal(details.length, 1)
  assert.equal(details[0].token, queries[0])
  settings.fail = false
  const [next] = await search('Clinic')
  next.choose()
  const point = await maps.point('example')
  assert(point && point.latitude === 53.5 && point.fetchedAt !== saved.fetchedAt)
  assert.notEqual(queries[0], queries[1])
  assert.equal(details[1].token, queries[1])
  maps.clearPlaces()
  maps.reusePoints([{ ...saved, fetchedAt: new Date(Date.now() - 29 * 86_400_000).toISOString() }])
  assert.deepEqual(await maps.points(['example']), [])
})

test('overlapping selections for one ID each terminate even with a location, and the latest wins', async () => {
  const { maps, queries, details, settings, release } = placeSessions()
  const { search } = maps.autocomplete()
  settings.delayed = true
  const [first] = await search('Cli')
  first.choose()
  const earlier = maps.points(['example'])
  settings.delayed = false
  settings.available = true
  settings.latitude = 53.544
  const [next] = await search('Cli')
  next.choose()
  const latest = maps.points(['example'])
  release()
  await earlier
  const [point] = await latest
  assert.equal(details.length, 2)
  assert.notEqual(details[0].token, details[1].token)
  assert.equal(details[0].token, queries[0])
  assert.equal(details[1].token, queries[1])
  assert.equal(point.latitude, 53.544)
  assert.deepEqual(await maps.points(['example']), [point])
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
  const { search } = maps.autocomplete()
  for (const i of addresses.keys()) {
    const suggestion = (await search('South'))[i]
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
  assert.deepEqual(requests, [['location'], ['displayName', 'formattedAddress']])
  requests.length = 0
  const both = await Promise.all([maps.point('second'), maps.landmark('second')])
  assert.equal(both[1], 'Example Mall, 123 Example Street, Edmonton, AB, Canada')
  assert.deepEqual(requests, [['location', 'displayName', 'formattedAddress']])
})
