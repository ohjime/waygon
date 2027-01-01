import assert from 'node:assert/strict'

// The test fleet has no Maps key. Exercise the UI and the client
// adapter with a browser-local library. Do not contact Google or send PII.
export function fakeMaps(preview = false) {
  const calls = (window.calls = { libraries: [], routes: [], polylines: 0, pans: 0 })
  calls.lookups = []
  const sessions = new WeakMap()
  let sessionCount = 0
  calls.sessions = []
  calls.terminations = []
  calls.pinLookups = []
  calls.access = []
  calls.baseMaps = []
  calls.cameras = []
  calls.mapListeners = 0
  calls.activeLines = 0
  calls.streetView = 0
  // Fail even if a caller catches the SDK error during map setup or cleanup.
  function forbiddenStreetView() {
    calls.streetView++
    throw new Error('Dispatch must not request a Street View panorama')
  }
  class AutocompleteSessionToken {}
  const AutocompleteSuggestion = {
    async fetchAutocompleteSuggestions({ input, includedRegionCodes, sessionToken }) {
      if (!(sessionToken instanceof AutocompleteSessionToken)) throw new Error('Missing session token')
      if (!sessions.has(sessionToken)) sessions.set(sessionToken, ++sessionCount)
      calls.sessions.push(sessions.get(sessionToken))
      function toPlace() {
        return new Place({id: this.placeId}, sessionToken)
      }
      calls.lookups.push(input)
      calls.countries = includedRegionCodes
      if (input === 'Fail lookup') throw new Error('Unavailable')
      if (input === 'No matches') return { suggestions: [] }
      if (input === 'Delayed' && !window.finishLookup) {
        await new Promise((resolve) => { window.finishLookup = resolve })
        return { suggestions: [] }
      }
      if (window.testCentres && (input === 'Southgate' || input === 'North')) {
        const south = input === 'Southgate'
        const name = south ? 'Southgate Centre' : 'Northgate Centre'
        const street = (south ? '111 Street' : '9499 137 Avenue') + ' Northwest, Edmonton, AB, Canada'
        return { suggestions: ['Other ' + name, name].map((title, i) => ({
          placePrediction: {
            placeId: (south ? 'POI_south' : 'POI_north') + i,
            mainText: { text: title },
            secondaryText: { text: street },
            text: { text: title + ', ' + street },
            types: ['establishment'],
            toPlace,
          },
        })) }
      }
      if (input === 'West edmon') {
        return { suggestions: [{ placePrediction: {
          placeId: 'POI_west', types: ['establishment'],
          mainText: { text: 'West Edmonton Mall' },
          text: { text: 'West Edmonton Mall, 170 Street Northwest, Edmonton, AB' },
          toPlace,
        } }] }
      }
      if (input === 'North Ga' || input === '7027') {
        const matches = input === 'North Ga'
          ? ['Northgate Centre', 'Sample Clinic at Northgate', 'The North Gate', 'Northgate Plaza', 'Centre Northgate West']
          : ['7027 Birch Street', '7027 Cedar Avenue', 'Suite 7027', 'Avenue 7027', '7027 Sample Drive']
        return { suggestions: matches.map((name, i) => ({
          placePrediction: {
            placeId: (input === 'North Ga' ? 'POI_' : 'Street_') + i,
            mainText: { text: name, matches: i === 1 && input === 'North Ga' ? [{startOffset: 17, endOffset: 24}] : [] },
            secondaryText: { text: '137 Avenue NorthWest, Edmonton, AB' },
            text: { text: name + ', 137 Avenue NorthWest, Edmonton, AB' },
            types: ['establishment'],
            toPlace,
          },
        })) }
      }
      const landmark = ['Edmonton City Hall', 'Art Gallery of Alberta', 'Royal Alberta Museum'].find(
        (name) => name.startsWith(input),
      )
      if (landmark) {
        return {
          suggestions: ['', ' East', ' West', ' North', ' South'].map((suffix, i) => ({
            placePrediction: {
              toPlace,
              placeId: landmark.replaceAll(' ', '_') + i,
              text: { text: landmark + suffix + ', Edmonton, AB, Canada' },
              types: ['establishment'],
            },
          })),
        }
      }
      const addresses = {
        Delayed: 'place_retry',
        North: 'place_a',
        '112 Centre': 'place_e',
        '22-84 North': 'place_f',
        Center: 'place_b',
        South: 'place_c',
        West: 'place_d',
      }
      return {
        suggestions: [
          {
            placePrediction: {
              placeId: addresses[input],
              toPlace,
              text: { text: input + ' sample street, Edmonton' },
              types:
                input === 'North'
                  ? ['establishment']
                  : input.startsWith('112')
                    ? ['premise']
                    : input.startsWith('22')
                      ? ['subpremise']
                      : ['street_address'],
            },
          },
        ],
      }
    },
  }
  class Place {
    #token
    constructor({ id }, token) {
      this.id = id
      this.#token = token
    }
    async fetchFields({ fields }) {
      // Only the first Details request on a prediction's own Place
      // inherits the Autocomplete session. Plain ID lookups have none.
      if (this.#token) {
        calls.terminations.push(sessions.get(this.#token))
        this.#token = undefined
      }
      calls.pinLookups.push({ id: this.id, fields })
      if (window.slowPlace === this.id)
        await new Promise(resolve => { window.releasePlace = resolve })
      if (window.expiredPlace === this.id) throw new Error('Expired place')
      if (this.id === 'POI_0') {
        this.displayName = 'Northgate Centre'
        this.formattedAddress = '137 Avenue NorthWest, Edmonton, AB, Canada'
      }
      if (this.id === 'POI_west') {
        this.displayName = 'West Edmonton Mall'
        this.formattedAddress = '8882 170 Street NW, Edmonton, AB, Canada'
        this.location = { toJSON: () => ({ lat: 53.52, lng: -113.61 }) }
        return
      }
      const lat = this.id === 'place_b' ? 53.54 : this.id === 'place_c' ? 53.53 : 53.55
      this.location = { toJSON: () => ({ lat, lng: -113.49 }) }
    }
  }
  const Route = {
    async computeRoutes(request) {
      if (request.fields.some((f) => f.includes('.')))
        throw new Error('The Route class only accepts top-level fields')
      calls.routes.push(request)
      if (window.failRoute) throw new Error('Route unavailable')
      if (window.holdRoute) {
        window.holdRoute = false
        await new Promise((resolve) => { window.releaseRoute = resolve })
      }
      return {
        routes: [
          {
            distanceMeters: window.routeMeters ?? 8250,
            durationMillis: window.routeMillis ?? 661000,
            createPolylines: () => [
              {
                setMap: (map) => {
                  calls.polylines++
                  calls.activeLines += map ? 1 : -1
                },
              },
            ],
          },
        ],
      }
    },
  }
  class Map {
    constructor(el, options) {
      calls.maps = (calls.maps || 0) + 1
      calls.baseMaps.push([options.mapTypeId, options.colorScheme, !!options.styles, !!options.mapId, options.streetViewControl])
      this.setOptions(options)
      el.setAttribute('data-rendered', 'true')
      this.parent = el
    }
    addListener(type, cb) {
      calls.mapListeners++
      const tap = (lat, lng, placeId) => cb({
        latLng: { lat: () => lat, lng: () => lng },
        ...(placeId && { placeId }),
      })
      if (type === 'click') calls.tap = tap
      return {
        remove() {
          calls.mapListeners--
          if (calls.tap === tap) delete calls.tap
        },
      }
    }
    getStreetView() { forbiddenStreetView() }
    setStreetView() { forbiddenStreetView() }
    moveCamera(options) { calls.cameras.push(options) }
    getZoom(){return 11}
    getCenter(){return {lat:()=>53.55}}
    setOptions(options) {
      if (options.streetView || options.streetViewControl) forbiddenStreetView()
    }
    fitBounds(bounds) {
      if (window.failMapDraw) throw new Error('Map drawing failed')
      calls.fittedPoints = bounds.points
    }
    getBounds() {return {contains: () => true}}
    setZoom() {}
    setCenter() {}
    panTo() {
      calls.pans++
    }
  }
  class LatLng {
    constructor(lat, lng) {
      this.lat = lat
      this.lng = lng
    }
    equals(other) {
      return this.lat === other.lat && this.lng === other.lng
    }
  }
  class ZoneShape {
    constructor(options){
      if(options.icons)calls.access.push(options.path)
      if(options.center)calls.corners=(calls.corners||0)+1
      if(options.paths)calls.polygons=(calls.polygons||0)+1
    }
    addListener(type,cb){if(type==='click')calls.finish=cb}
    setMap(){}
    setRadius(){}
  }
  class LatLngBounds {
    points = []
    union() {return this}
    isEmpty(){return !this.center}
    extend(p) {
      this.points.push([p.lat,p.lng])
      this.center = p
    }
    getNorthEast() {
      return this.center
    }
    getSouthWest() {
      return this.center
    }
    getCenter() {
      return this.center
    }
  }
  class OverlayView {
    static preventMapHitsAndGesturesFrom() {}
    setMap(m) {
      this.map = m
      if (m) {
        this.onAdd()
        this.draw?.()
      }
      else this.onRemove()
    }
    getPanes() {
      return { overlayMouseTarget: this.map.parent, overlayLayer: this.map.parent }
    }
    getProjection() {
      // Give vehicles in screenshot fixtures distinct click targets.
      if (preview) {
        const { clientWidth, clientHeight } = this.map.parent
        const trip = this.map.parent.closest('.ow-res-canvas')
        const within = value => Math.min(1, Math.max(0, value))
        // Respect the trip canvas padding used by the real map.
        return { fromLatLngToDivPixel: p => ({
          x: 48 + (clientWidth - 96) * within(0.5 + (p.lng + 113.495) * 25),
          y: trip
            ? 68 + (clientHeight - 152) * within(0.5 - (p.lat - 53.545) * 50)
            : 40 + (clientHeight - 80) * within(0.5 - (p.lat - 53.545) * 38),
        }) }
      }
      return { fromLatLngToDivPixel: (p) => ({ x: p?.lat === 53.55 ? 160 : p?.lat === 53.56 ? 220 : p?.lat === 53.51 ? 280 : 100, y: 100 }) }
    }
  }
  window.google = {
    maps: {
      StreetViewPanorama: forbiddenStreetView,
      importLibrary: async (name) => {
        calls.libraries.push(name)
        if (name === 'streetView') forbiddenStreetView()
        return {
          AutocompleteSuggestion,
          AutocompleteSessionToken,
          Place,
          Route,
          Map,
          StreetViewPanorama: forbiddenStreetView,
          LatLng,
          LatLngBounds,
          OverlayView,
          Polygon:ZoneShape,
          Polyline:ZoneShape,
          Circle:ZoneShape,
          event: { clearInstanceListeners() {} },
        }
      },
    },
  }
}

async function checkRoadMap(page) {
  const options = await page.evaluate(() => window.calls.baseMaps)
  assert(options.length)
  for (const data of options) assert.deepEqual(data, ['roadmap', 'LIGHT', false, false, false])
  assert.equal(await page.evaluate(() => window.calls.streetView), 0)
  assert.equal(await page.locator('.street-map > canvas').count(), 0, 'Google must not load the development canvas')
}

async function prepareMaps(page, base, external, errors) {
  page.on('pageerror', (e) => errors.push(e.name))
  await page.route('**/*', (r) => {
    const url = new URL(r.request().url())
    if (url.origin === base) return r.continue()
    external.push(url.origin)
    return r.abort()
  })
  await installMapFixture(page, base)
}

export async function installMapFixture(page, base) {
  await page.route(base + '/api/dispatch/maps', (r) =>
    r.fulfill({ json: { browserKey: 'fixture-local-only' } }),
  )
  await page.addInitScript(fakeMaps)
}

export async function drawTestZone(page) {
  await page.locator('.zone-google [data-rendered="true"]').waitFor()
  await page.getByRole('button', { name: 'Draw New Shape', exact: true }).click()
  const points = [[53.55, -113.52], [53.56, -113.48], [53.52, -113.47]]
  for (const [i, point] of points.entries()) {
    const count = await page.evaluate(([lat, lng]) => {
      const before = window.calls.corners || 0
      window.calls.tap(lat, lng)
      return before
    }, point)
    await page.waitForFunction((threshold) => window.calls.corners >= threshold, count + i + 1)
  }
  await page.evaluate(() => window.calls.finish())
  await page.getByRole('button', { name: 'Edit Shape 1', exact: true }).waitFor()
  assert.ok(await page.evaluate(() => window.calls.polygons > 0))
}

async function checkTouchPlaces(page, base) {
  await page.goto(base)
  const button = (name) => page.getByRole('button', { name, exact: true })
  await button('New Booking').tap()
  await page.getByPlaceholder('Search Google Maps for pickup').waitFor()
  await button('+ Add stop').tap()
  const linked = page.getByText('Linked', { exact: true })
  const field = (name) => page.getByRole('combobox', { name, exact: true })
  async function choose(label, query) {
    const input = field(label)
    await input.tap()
    await page.waitForFunction(el => el === document.activeElement, await input.elementHandle())
    // Start at the drawer's lower edge, where the footer can hide results.
    await input.evaluate((el) => el.scrollIntoView({ block: 'end' }))
    await page.keyboard.type(query)
    assert.equal(await input.inputValue(), query, label + ' must accept typing after the previous selection')
    const list = page.getByRole('listbox', { name: label + ' suggestions' })
    const options = list.getByRole('option')
    await options.first().waitFor()
    assert.equal(await options.count(), 5)
    assert(await input.evaluate((el) => document.activeElement === el), label + ' lost focus')
    // Locator.tap would scroll the option into view and hide a clipping bug.
    const first = await options.first().elementHandle()
    const point = await page.waitForFunction((el) => {
      const box = el.getBoundingClientRect()
      const x = box.left + box.width / 2
      const y = box.top + box.height / 2
      return el.contains(document.elementFromPoint(x, y)) && { x, y }
    }, first)
    const { x, y } = await point.jsonValue()
    await page.touchscreen.tap(x, y)
    await list.waitFor({ state: 'detached' })
    assert((await input.inputValue()).startsWith(query))
    assert((await input.inputValue()).endsWith(', Edmonton, AB, Canada'))
  }
  // Model the reduced space above a keyboard, then restore the full height.
  await page.setViewportSize({ width: 390, height: 430 })
  await choose('Pickup Location *', 'Edmonton City H')
  await choose('Stop 1', 'Art Gallery of Al')
  await page.setViewportSize({ width: 390, height: 740 })
  await choose('Destination', 'Royal Alberta Mu')
  assert.equal(await linked.count(), 3)
  assert.deepEqual(await page.evaluate(() => window.calls.terminations), [1, 2, 3])
  await page.getByText('8.25 km · ~12 min · Excludes traffic').waitFor()
  assert.equal(await button('Preview driving route').count(),0)
  assert.equal(await page.getByText('Manual estimate').count(),0)
  assert.equal(await page.locator('dialog .ow-route-pin, dialog canvas').count(),0)
  await field('Destination').press('Backspace')
  assert.equal(await linked.count(), 2)
  await page.getByText('8.25 km · ~12 min · Excludes traffic').waitFor({state:'detached'})
  assert.equal(await button('Preview driving route').count(), 0)
}

async function checkSelectedAddresses(page, base) {
  assert.equal(base, 'http://127.0.0.1:18190')
  const north = 'Northgate Centre, 9499 137 Avenue Northwest, Edmonton, AB, Canada'
  const south = 'Southgate Centre, 111 Street Northwest, Edmonton, AB, Canada'
  const queries = []
  await page.route(base + '/api/dispatch/places', r => {
    queries.push(r.request().postDataJSON())
    return r.abort()
  })
  const writes = []
  await page.route(base + '/api/dispatch/rides', r => {
    writes.push(r.request().postDataJSON())
    return r.fulfill({json: { id: 'RES-OW123456', version: 1 }})
  })
  await page.goto(base)
  await page.evaluate(() => {
    window.testCentres = true
    window.expiredPlace = 'POI_south1'
    window.slowPlace = 'POI_north1'
    window.failRoute = true
  })
  await page.getByRole('button', {name:'New Booking', exact:true}).tap()
  const draft = page.getByRole('dialog', {name:'New Booking'})
  const pickup = draft.getByRole('combobox', {name:'Pickup Location *',exact:true})
  const destination = draft.getByRole('combobox', {name:'Destination',exact:true})
  await draft.getByLabel('First Name *').fill('Fictional')
  await draft.getByLabel('Last Name *').fill('Traveller')
  await draft.getByLabel(/^Phone( \*)?$/).first().fill('7805550199')
  async function select(field, query) {
    await field.tap()
    await page.waitForFunction(el => el === document.activeElement, await field.elementHandle())
    // A phone keyboard commits text directly to the focused input.
    await page.keyboard.insertText(query)
    const option = draft.getByRole('listbox').getByRole('option', { name: new RegExp('^' + query) })
    const shown = await option.getAttribute('aria-label')
    assert.equal(await option.locator('span').first().textContent(), shown)
    await option.tap()
    assert.equal(await field.inputValue(), shown)
  }
  await select(pickup, 'North')
  await waitAddress(pickup, north)
  await select(destination, 'Southgate')
  await waitAddress(destination, south)
  assert.equal(await draft.getByLabel(/address for the driver/i).count(), 0)
  assert.deepEqual(await draft.locator('.ow-place-value > span').allTextContents(), [north, south])
  for (const value of await draft.locator('.ow-place-value > span').all())
    assert(await value.evaluate(el => el.scrollWidth <= el.clientWidth && el.scrollHeight <= el.clientHeight))
  await page.waitForFunction(() => !!window.releasePlace)
  await draft.getByRole('button', {name:'Book Ride',exact:true}).tap()
  await draft.getByText('Saving…', {exact:false}).waitFor()
  assert.equal(writes.length, 0)
  assert.equal(await page.evaluate(() => window.calls.routes.length), 0, 'Directions must wait for selected coordinates')
  await page.evaluate(() => window.releasePlace())
  await draft.waitFor({state:'detached'})
  assert.deepEqual(queries, [], 'Google selections must not trigger a municipal address comparison')
  assert.equal(writes.length, 1)
  const { booking, placePoints } = writes[0]
  assert.equal(booking.pickup, north)
  assert.equal(booking.destination, south)
  assert.equal(booking.pickupPlaceId, 'POI_north1')
  assert.equal(booking.destinationPlaceId, 'POI_south1')
  assert.deepEqual(booking.landmarkIds, [])
  assert(!booking.pickupPoint && !booking.destinationPoint)
  assert.deepEqual(placePoints.map(p => [p.placeId, p.latitude, p.longitude]), [['POI_north1', 53.55, -113.49]])
  assert.deepEqual(await page.evaluate(() => window.calls.pinLookups.map(p => p.fields)), [['location'], ['location']])
  assert.deepEqual(await page.evaluate(() => window.calls.terminations), [1, 2])
  assert(!JSON.stringify(writes).includes('sessionToken'))
  const routes = await page.evaluate(() => window.calls.routes)
  assert.equal(routes.length, 1)
  assert.deepEqual(routes[0].origin, { lat: 53.55, lng: -113.49 })
  assert.deepEqual(routes[0].destination, { id: 'POI_south1' }, 'A missing position falls back to the ID, never a guessed address')
  console.log('Mobile selection preserved both exact address labels despite failed directions and a delayed or missing coordinate.')
}

async function waitAddress(field, address) {
  await field.page().waitForFunction(([el, text]) => el.value === text, [await field.elementHandle(), address])
}

async function checkPlaceRecovery(page, base) {
  // A temporary settings failure must not force a reload and lose the draft.
  const settings = Promise.withResolvers()
  await page.route(base + '/api/dispatch/maps', async (route) => {
    await settings.promise
    await route.fallback()
  }, { times: 1 })
  await page.route(base + '/api/dispatch/maps', (route) => route.fulfill({ status: 503 }), { times: 1 })
  let localSearches = 0
  await page.route(base + '/api/dispatch/places', (r) => {
    localSearches++
    return r.abort()
  })
  await page.clock.install()
  await page.goto(base)
  const button = (name) => page.getByRole('button', { name, exact: true })
  await button('New Booking').click()
  const pickup = page.getByLabel('Pickup Location *', { exact: true })
  await pickup.fill('Ed')
  await button('Address search unavailable · Retry').click()
  assert.equal(await pickup.inputValue(), 'Ed')
  await pickup.fill('Edm')
  await page.clock.fastForward(500)
  assert.equal(localSearches, 0)
  assert.equal(await page.getByRole('listbox').count(), 0)
  settings.resolve()
  await page.getByRole('option', { name: 'Edmonton City Hall, Edmonton, AB, Canada' }).waitFor()
  assert.equal(await pickup.getAttribute('aria-activedescendant'), null)
  assert.equal(await page.getByText(/search unavailable/i).count(), 0)
  await pickup.fill('Delayed')
  await page.getByText('Searching Google Maps…').waitFor()
  await page.clock.fastForward(10_100)
  await button('Retry search').click()
  const option = page.getByRole('option', { name: 'Delayed sample street, Edmonton' })
  await option.waitFor()
  await page.evaluate(() => window.finishLookup())
  await pickup.press('ArrowDown')
  await pickup.press('Enter')
  assert.equal(await pickup.inputValue(), 'Delayed sample street, Edmonton')
  assert.deepEqual(await page.evaluate(() => window.calls.lookups), ['Edm', 'Delayed', 'Delayed'])
  assert.deepEqual(await page.evaluate(() => window.calls.sessions), [1, 1, 1])
  assert.deepEqual(await page.evaluate(() => window.calls.terminations), [1])

  // Model an overlay keyboard that leaves the full two-column form laid out.
  await page.setViewportSize({ width: 1316, height: 1080 })
  const destination = page.getByLabel('Destination', { exact: true })
  await destination.fill('Royal Alberta Mu')
  const panel = page.locator('.ow-place-results')
  await panel.getByRole('listbox').waitFor()
  const keyboardTop = await destination.evaluate((el) => {
    const height = Math.ceil(el.getBoundingClientRect().bottom) + 20
    Object.defineProperty(window.visualViewport, 'height', { value: height })
    window.visualViewport.dispatchEvent(new Event('resize'))
    return height
  })
  const box = await panel.boundingBox()
  assert(box.y >= 0 && box.y + box.height <= keyboardTop)
  await destination.press('ArrowUp')
  await destination.press('Enter')
  assert.equal(await destination.inputValue(), 'Royal Alberta Museum South, Edmonton, AB, Canada')
}

// Simulate an operator who pauses mid-name, selects the result and then
// changes fields. Use elapsed browser time, never a billable Places call.
async function checkPlaceTiming(page, base) {
  await page.clock.install()
  await page.goto(base)
  await page.getByRole('button', { name: 'New Booking', exact: true }).click()
  const pickup = page.getByPlaceholder('Search Google Maps for pickup')
  const destination = page.getByRole('combobox', { name: 'Destination', exact: true })
  await pickup.waitFor()
  await page.clock.pauseAt(new Date(Date.now() + 2000))
  const advance = (ms) => page.clock.runFor(ms)
  const lookups = () => page.evaluate(() => window.calls.lookups)
  await pickup.fill('We')
  await advance(600)
  assert.deepEqual(await lookups(), [])
  for (const prefix of ['Wes', 'West', 'West e', 'West ed', 'West edm']) {
    await pickup.fill(prefix)
    await advance(100)
  }
  await advance(249)
  assert.deepEqual(await lookups(), [], 'Typing must restart the 350 ms delay')
  await advance(1)
  await page.waitForFunction(() => window.calls.lookups.length === 1)
  assert.deepEqual(await lookups(), ['West edm'])
  await pickup.fill('West edmon')
  await advance(350)
  await page.getByRole('option', { name: /West Edmonton Mall/ }).waitFor()
  await pickup.press('ArrowDown')
  await pickup.press('Enter')
  await advance(500)
  assert.deepEqual(await lookups(), ['West edm', 'West edmon'], 'Selection must not start a search')
  await pickup.fill('North')
  await advance(350)
  await pickup.press('Escape')
  await pickup.fill('Center')
  await advance(350)
  await destination.fill('South')
  await advance(350)
  assert.deepEqual(await lookups(), ['West edm', 'West edmon', 'North', 'Center', 'South'])
  assert.deepEqual(await page.evaluate(() => window.calls.sessions), [1, 1, 2, 3, 4])
  await destination.fill('West')
  await advance(250)
  await destination.fill('')
  await advance(500)
  assert.equal((await lookups()).length, 5, 'Clearing cancels pending work')
  // The same place is already cached. An explicit choice still ends a new session.
  await destination.fill('West edmon')
  await advance(350)
  await page.getByRole('option', { name: /West Edmonton Mall/ }).click()
  await pickup.fill('North')
  await advance(350)
  await pickup.fill('   ')
  await pickup.fill('Center')
  await advance(350)
  await pickup.press('Tab')
  await pickup.fill('North')
  await advance(350)
  await pickup.fill('No')
  await pickup.press('Escape')
  await pickup.fill('South')
  await advance(350)
  const calls = await page.evaluate(() => window.calls)
  assert.deepEqual(calls.sessions, [1, 1, 2, 3, 4, 5, 6, 7, 8, 9])
  assert.deepEqual(calls.terminations, [1, 5])
  assert.deepEqual(calls.pinLookups, Array(2).fill({ id: 'POI_west', fields: ['location'] }))
  console.log('Places reused tokens within a search, terminated both selections and retired dismissed searches.')
}

async function checkReservationMap(page, base) {
  const api = base + '/api/dispatch'
  const id = 'RES-OW90333'
  const booking = {
    guest: { firstName: 'Sample', lastName: 'Guest', phone: '780-555-0111' },
    pickupLocal: '2026-12-29T09:00', passengers: 1, payment: 'External',
    service: 'Accessible Van', serviceId: 'fixture',
    pickup: 'North sample street, Edmonton', pickupPlaceId: 'place_a',
    stops: [{ address: 'Center sample street, Edmonton', placeId: 'place_b' }],
    destination: 'South sample street, Edmonton', destinationPlaceId: 'place_c',
  }
  const ride = {
    id, version: 1, driverId: '', progress: 'scheduled', billing: 'open', booking,
    plannedDrive: {source:'local', distanceMeters:7100, durationMinutes:16},
    placePoints: ['place_a','place_b','place_c'].map((placeId,i) => ({
      placeId,latitude:[53.55,53.56,53.57][i],longitude:-113.49,fetchedAt:new Date().toISOString(),
    })),
    pickupAt: '2026-12-29T09:00:00-07:00', bookedBy: 'Sample Staff', events: [], deliveries: [],
  }
  const rates = { mode: 'flat', base: 1500, waiting: 0, tax: 0, tip: 0, grace: 0 }
  const quotes = []
  const requests = []
  const assigned = { id:'D1', name:'Sample Driver', vehicle:'Van 1', online:true, busy:true,
    location:{latitude:53.51, longitude:-113.60, sampledAt:ride.pickupAt} }
  const unrelated = { id:'D2', name:'Unrelated Driver', vehicle:'Van 2', online:true,
    location:{latitude:53.5, longitude:-113.6, sampledAt:ride.pickupAt} }
  await page.route(api + '/pricing', (r) => r.fulfill({ json: { rules: [{
    id: 'fixture', kind: 'service', version: 1, data: { name: booking.service, rates, roundTrip: true },
  }] } }))
  await page.route(api + '/rides/search', (r) => r.fulfill({ json: {
    rows: [{ ...ride, ...booking, passenger: 'Sample Guest' }],
    drivers: [assigned, unrelated],
    fleetNow: ride.pickupAt, unconfirmed: 0, more: false,
  } }))
  await page.route(api + '/rides/' + id, (r) => {
    requests.push(r.request().method())
    return r.fulfill({ json: ride })
  })
  const history = ['queued', 'sending', 'disabled'].map((state, i) => ({
    state, recordedAt: '2026-12-28T20:15:0' + i + 'Z',
  }))
  await page.route(api + '/rides/' + id + '/deliveries', (r) => r.fulfill({ json: { items: [{
    id: 'fixture', channel: 'email', purpose: 'confirmation', version: 1, attempts: 1, state: 'disabled',
    requestedBy: 'Sample Staff', created: history[0].recordedAt, changedAt: history[2].recordedAt, events: history,
  }] } }))
  await page.route(api + '/quote?*', (r) => {
    const req = r.request()
    const { distanceMeters, durationMinutes, serviceId, rates: override } = req.postDataJSON()
    if (ride.source === 'Trip CSV') {
      assert.equal(serviceId, 'fixture')
      assert.equal(override, undefined, 'Fixed historical amount leaked into the current price')
    }
    quotes.push([new URL(req.url()).searchParams.get('rideId'), distanceMeters, durationMinutes])
    return r.fulfill({ json: {
      service: booking.service, source: booking.service, rates, distanceMeters, durationMinutes,
      surcharges: [], charges: { subtotal: 1500, total: 1500 },
    } })
  })
  // Give every address a different Google-only ID. No request should be
  // made by showing multiple pages of the table or by a live refresh.
  const boardRoute = api + '/rides/search'
  const largeBoard = (r) => r.fulfill({ json: {
    rows: Array.from({ length: 100 }, (_, i) => ({ ...ride, ...booking, id: 'LEGACY-' + i,
      passenger:'Example Customer', pickup: 'Saved map pin', pickupLandmarkId: 'POI_' + i,
      destination: 'Former…', destinationLandmarkId: 'Other_' + i })),
    drivers: [], fleetNow: ride.pickupAt, unconfirmed: 0, more: false,
  } })
  await page.route(boardRoute, largeBoard)
  await page.goto(base)
  const last = page.getByRole('button', { name: 'LEGACY-99', exact: true })
  await last.waitFor()
  await page.waitForTimeout(450)
  await last.scrollIntoViewIfNeeded()
  await page.waitForTimeout(450)
  const reload = page.waitForResponse(r => r.url() === boardRoute)
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
  await reload
  await page.waitForTimeout(450)
  const network = () => page.evaluate(() => [window.calls.maps || 0, window.calls.routes.length,
    window.calls.lookups.length, window.calls.pinLookups.length])
  assert.deepEqual(await network(), [0, 0, 0, 0])
  const firstCell = page.getByRole('button', { name:'Show full Pick-Up address', exact:true }).first()
  await firstCell.click()
  await page.getByText('Northgate Centre, 137 Avenue NorthWest, Edmonton, AB, Canada', {exact:true}).waitFor()
  assert.deepEqual(await network(), [0, 0, 0, 1])
  await page.unroute(boardRoute, largeBoard)
  console.log('One hundred rows, scrolling and a board refresh made zero Google requests. One manual address lookup made one.')
  const sheet = page.getByRole('dialog', { name: 'Reservation', exact: true })
  const button = (name) => sheet.getByRole('button', { name, exact: true })
  const pins = sheet.locator('.ow-route-pin')
  const car = sheet.locator('.ow-res-canvas .street-pin[data-vehicle]')
  const actions = async (name) => {
    await button('Actions').click()
    await button(name).click()
  }
  const open = async () => {
    await page.goto(base)
    await page.getByRole('button', { name: id }).click()
    await sheet.getByText('Sample Guest').waitFor()
  }
  await open()
  await sheet.locator('.ow-google-map [data-rendered=true]').waitFor()
  await pins.nth(2).waitFor({ state: 'attached' })
  await checkRoadMap(page)
  assert.deepEqual(await pins.allTextContents(), ['A', '1', 'B'])
  assert.equal(await sheet.getByText(/Use local map|Preview driving route|Google Maps receives|^Linked$/).count(), 0)
  assert.equal(await car.count(), 0, 'Unassigned trip must not show a driver')
  await button('Estimate distance and duration').waitFor()
  assert.equal(await sheet.getByText(/7\.10 km/).count(), 0, 'Old reservation responses cannot restore a retired estimate')
  const driver = sheet.getByRole('combobox', { name: 'Driver', exact: true })
  await driver.fill('Van 1')
  await driver.press('ArrowDown')
  await driver.press('Enter')
  assert.equal(await driver.inputValue(), 'Sample Driver')
  await driver.focus()
  await driver.press('Escape')
  await sheet.getByLabel('Internal Notes').fill('Sample notes')
  await button('Actions').click()
  assert.equal(await button('Farm Out').count(), 0)
  assert(await button('Notifications').isDisabled())
  await page.keyboard.press('Escape')
  await button('Get Quote').waitFor({ state: 'detached' })
  await page.waitForTimeout(250)
  assert.equal(await page.evaluate(() => window.calls.routes.length), 0, 'Opening, assigning and editing notes only need pins')
  assert.equal(await page.evaluate(() => window.calls.activeLines), 0)
  await actions('Get Quote')
  await sheet.getByText('8.25 km · 12 min').waitFor()
  assert.deepEqual(await sheet.locator('.ow-quote-trip li').evaluateAll(items => items.map(el => el.dataset.pin)), ['A', '1', 'B'])
  await button('Done').click()
  assert.deepEqual(quotes, [[id, 8250, 12]])
  await actions('Pricing & stops')
  assert.equal(await sheet.getByLabel('Distance (km)').count(), 0)
  assert.equal(await sheet.getByLabel('Duration (min)').count(), 0)
  const calls = await page.evaluate(() => window.calls)
  assert.equal(calls.maps, 1)
  assert.equal(calls.routes.length, 1)
  assert.deepEqual(calls.lookups, [])
  assert.deepEqual(calls.pinLookups, [])
  assert.deepEqual(calls.routes[0].fields, ['distanceMeters','durationMillis'])
  assert(!JSON.stringify(calls.routes).includes('sample street'))
  assert.deepEqual(calls.routes[0].origin, { lat: 53.55, lng: -113.49 })
  assert.deepEqual(calls.routes[0].intermediates, [{ location: { lat: 53.56, lng: -113.49 } }])
  assert.deepEqual(calls.routes[0].destination, { lat: 53.57, lng: -113.49 })

  // A late directions result cannot redraw an old trip over edited stops.
  await page.evaluate(() => { window.holdRoute = true })
  await button('Swap pickup and destination').click()
  await page.waitForFunction(() => !!window.releaseRoute)
  assert.deepEqual(await pins.allTextContents(), ['A', '1', 'B'])
  await button('Remove stop 1').click()
  await pins.nth(1).waitFor({ state: 'attached' })
  await page.evaluate(() => window.releaseRoute())
  assert.deepEqual(await pins.allTextContents(), ['A', 'B'])
  assert.deepEqual(await page.evaluate(() => window.calls.routes.at(-1).origin), { lat: 53.57, lng: -113.49 })
  assert.equal(await page.evaluate(() => window.calls.maps), 1)
  await actions('Discard edits')
  await pins.nth(2).waitFor({ state: 'attached' })
  await button('Estimate distance and duration').waitFor()
  assert.equal(await sheet.getByText(/7\.10 km/).count(), 0, 'Old reservation responses cannot restore a retired estimate')
  await actions('View Audit Log')
  const audit = sheet.locator('.ow-audit')
  await audit.getByText(/Requested by Sample Staff/).waitFor()
  await audit.getByText('Status history').click()
  assert.deepEqual((await audit.locator('.ow-delivery li').allTextContents()).map(s => s.split(' · ')[0]),
    ['queued', 'sending', 'disabled'])
  await button('Done').click()
  await actions('Delete Ride')
  const remove = page.getByRole('dialog', { name: 'Delete ' + id + '?' })
  await remove.getByText(/moves it to Archived/).waitFor()
  await remove.getByRole('button', { name: 'Keep ride' }).click()
  // Both actions only prepare a new trip. No command is sent to the original.
  const draft = page.getByRole('dialog', { name: 'New Booking' })
  for (const reverse of [false, true]) {
    if (reverse) await open()
    await actions(reverse ? 'Book Return Trip' : 'Book a Copy')
    await draft.waitFor()
    assert.equal(await draft.getByLabel('Pickup Location *', { exact: true }).inputValue(), reverse ? booking.destination : booking.pickup)
    assert.equal(await draft.getByLabel('Destination', { exact: true }).inputValue(), reverse ? booking.pickup : booking.destination)
    assert.equal(await draft.getByLabel('Stop 1', { exact: true }).inputValue(), booking.stops[0].address)
    await page.keyboard.press('Escape')
    await page.getByRole('dialog', {name:'Discard booking draft?'}).getByRole('button', {name:'Discard draft'}).click()
    await draft.waitFor({ state: 'detached' })
  }

  // A supplied distance and duration require no automatic calculation, even
  // for Get Quote. The original booking keeps them. A new copy starts fresh.
  booking.distanceMeters = 4100
  booking.durationMinutes = 9
  await open()
  await pins.nth(2).waitFor({state:'attached'})
  await sheet.getByText('4.10 km · ~9 min').waitFor()
  assert.equal(await button('Estimate distance and duration').count(), 0)
  await actions('Get Quote')
  await sheet.getByText('4.10 km · 9 min').waitFor()
  await button('Done').click()
  assert.deepEqual(quotes.at(-1), [id,4100,9])
  assert.equal(await page.evaluate(() => window.calls.routes.length), 0)
  await actions('Book a Copy')
  await draft.getByText('8.25 km · ~12 min · Excludes traffic').waitFor()
  assert.equal(await page.evaluate(() => window.calls.routes.length), 1)
  await draft.getByRole('button', { name: 'Cancel', exact: true }).click()
  await page.getByRole('dialog', {name:'Discard booking draft?'}).getByRole('button', {name:'Discard draft'}).click()
  await draft.waitFor({ state: 'detached' })
  delete booking.distanceMeters
  delete booking.durationMinutes

  // A fresh selection of the saved stop must close its session and supersede
  // the older saved point for both the map and the next driving estimate.
  await open()
  await pins.nth(2).waitFor({state:'attached'})
  await page.evaluate(() => { window.slowPlace = 'place_b' })
  const via = sheet.getByLabel('Stop 1', {exact:true})
  await via.fill('Center')
  await sheet.getByRole('option', {name: booking.stops[0].address}).click()
  await page.waitForFunction(() => !!window.releasePlace)
  await button('Swap pickup and destination').click()
  await page.evaluate(() => window.releasePlace())
  await page.waitForFunction(() => window.calls.routes.length > 0)
  assert.deepEqual(await page.evaluate(() => window.calls.routes.at(-1).intermediates),
    [{ location: { lat: 53.54, lng: -113.49 } }])
  // A failed selection gets one attempt. Only a deliberate retry issues
  // a standalone lookup by ID, without reusing the previous session.
  await page.evaluate(() => { window.expiredPlace = 'place_d' })
  await via.fill('West')
  await sheet.getByRole('option', { name: 'West sample street, Edmonton' }).click()
  await button('Retry missing pins').waitFor()
  assert.deepEqual(await page.evaluate(() => window.calls.pinLookups.map(p => p.id)), ['place_b', 'place_d'])
  await page.evaluate(() => { window.expiredPlace = undefined })
  await button('Retry missing pins').click()
  await pins.nth(2).waitFor({state:'attached'})
  assert.deepEqual(await page.evaluate(() => window.calls.pinLookups.map(p => p.id)), ['place_b', 'place_d', 'place_d'])
  assert.deepEqual(await page.evaluate(() => window.calls.terminations), [1, 2])
  await actions('Discard edits')

  // Even if an old tab still holds the response, an expired pin needs
  // a fresh position. Leave its label and the other two pins alone.
  ride.placePoints[1].fetchedAt = new Date(Date.now() - 29 * 86_400_000).toISOString()
  await open()
  await pins.nth(2).waitFor({state:'attached'})
  assert.deepEqual(await page.evaluate(() => window.calls.pinLookups), [{id:'place_b',fields:['location']}])
  assert.deepEqual(await page.evaluate(() => window.calls.terminations), [])
  assert.equal(await page.evaluate(() => window.calls.routes.length), 0)
  assert.equal(await sheet.getByLabel('Stop 1', {exact:true}).inputValue(), booking.stops[0].address)
  assert(await button('Update').isDisabled())
  // A historical trip may have a linked pickup and a plain-text destination.
  delete booking.destinationPlaceId
  delete booking.stops
  delete ride.placePoints
  delete ride.plannedDrive
  ride.progress = 'completed'
  ride.billing = 'closed'
  ride.driverId = 'D1'
  const dispatcher = async (r) => {
    const settings = await (await r.fetch()).json()
    await r.fulfill({ json: { ...settings, dispatchOnly: true } })
  }
  await page.route(api + '/settings', dispatcher)
  await open()
  await pins.first().waitFor({ state: 'attached' })
  assert.deepEqual(await pins.allTextContents(), ['A'])
  assert.deepEqual(await page.evaluate(() => window.calls.pinLookups), [{ id: 'place_a', fields: ['location'] }])
  assert.equal(await page.evaluate(() => window.calls.routes.length), 0)
  assert(await sheet.getByLabel('Pickup Location *').isEditable())
  await sheet.locator('.ow-customer summary').click()
  for (const name of ['First Name *', 'Last Name *', 'Phone Ext']) {
    assert(await sheet.getByLabel(name, {exact:true}).evaluate(el => el.readOnly), name)
  }
  assert(await sheet.getByLabel(/^Phone( \*)?$/).first().evaluate(el => el.readOnly))
  assert(await sheet.getByLabel('Internal Notes').isEditable())
  await sheet.getByLabel('Internal Notes').fill('Fictional correction')
  assert(await button('Update').isEnabled())
  await sheet.getByLabel('Internal Notes').fill('')
  assert(await button('Update').isDisabled())
  await page.unroute(api + '/settings', dispatcher)
  // An imported address can use an earlier imported pickup for preview
  // without a paid lookup, sending labels or editing the historical ride.
  ride.source = 'Trip CSV'
  delete booking.serviceId
  booking.rates = {...rates, base:3119}
  ride.fare = {service:booking.service, source:'Fixed CSV fare', rates:booking.rates, charges:{subtotal:3119,total:3119}}
  ride.importedDestinationHint = {latitude:53.54, longitude:-113.47}
  await open()
  await pins.nth(1).waitFor({state:'attached'})
  assert.deepEqual(await pins.allTextContents(), ['A','B'])
  await sheet.getByText(/Approximate pin from a matching address/).waitFor()
  assert.equal(await page.evaluate(() => window.calls.routes.length),0)
  assert.equal(await page.evaluate(() => window.calls.activeLines),0)
  assert.deepEqual(await page.evaluate(() => window.calls.pinLookups),[{id:'place_a',fields:['location']}])
  assert(await button('Update').isDisabled())
  // The drawn endpoint uses the imported hint. Pricing is a read-only comparison.
  assert.equal(await pins.nth(1).evaluate(el => el.style.left), '100px')
  assert.equal(await car.count(), 0, 'Completed trip must not show the driver')
  await actions('Get Quote')
  await sheet.getByText(/Booked estimate · CAD .*31\.19/).waitFor()
  await sheet.getByText(/Estimated CAD .*15\.00/).waitFor()
  await button('Done').click()
  assert(await button('Update').isDisabled())
  assert.deepEqual(quotes.at(-1), [id,8250,12])
  assert.equal(await page.evaluate(() => window.calls.routes.length), 1)
  assert.deepEqual(await page.evaluate(() => window.calls.routes[0].destination),{lat:53.54,lng:-113.47})
  booking.serviceId = 'fixture'
  delete booking.rates
  delete ride.fare
  delete ride.importedDestinationHint
  delete ride.source
  // Previously saved business selections had only the ID and the search fragment.
  const prior = booking.pickup
  booking.pickup = 'Saved map pin'
  booking.pickupPlaceId = 'POI_0'
  await open()
  await pins.first().waitFor({ state: 'attached' })
  assert.equal(await sheet.getByLabel('Pickup Location *').inputValue(), 'Northgate Centre, 137 Avenue NorthWest, Edmonton, AB, Canada')
  assert.deepEqual(await page.evaluate(() => window.calls.lookups), [])
  assert.deepEqual(await page.evaluate(() => window.calls.pinLookups), [
    { id: 'POI_0', fields: ['location','displayName','formattedAddress'] },
  ])
  assert(await button('Update').isDisabled())
  booking.pickup = prior
  booking.pickupPlaceId = 'place_a'
  // A retired place ID on a partial itinerary should preserve the other pin.
  booking.destinationPoint = { latitude: 53.55, longitude: -113.49 }
  booking.stops = [{ address: 'No link' }]
  await page.addInitScript(() => { window.expiredPlace = 'place_a' })
  await open()
  await button('Retry missing pins').waitFor()
  assert.deepEqual(await pins.allTextContents(), ['B'])
  await page.evaluate(() => { window.expiredPlace = undefined })
  await button('Retry missing pins').click()
  await pins.nth(1).waitFor({ state: 'attached' })
  assert.deepEqual(await pins.allTextContents(), ['A', 'B'])
  const coincident = await pins.evaluateAll(items => items.map(el =>
    [el.dataset.tag, el.dataset.facing, el.style.left, el.style.top]))
  assert.deepEqual(coincident, [['Pickup','down','160px','100px'],['Drop-off','up','160px','100px']])
  delete booking.stops
  delete booking.pickupPlaceId
  booking.pickupPoint = { latitude: 53.54, longitude: -113.51 }
  await page.addInitScript(() => { window.failRoute = true })
  await open()
  await pins.nth(1).waitFor({ state: 'attached' })
  await sheet.locator('.ow-google-map [data-rendered=true]').waitFor()
  assert.deepEqual(await pins.allTextContents(), ['A', 'B'])
  assert.equal(await sheet.locator('.street-map canvas').count(), 0)
  assert.equal(await page.evaluate(() => window.calls.routes.length), 0)
  await actions('Get Quote')
  await sheet.getByText(/Estimated CAD .*15\.00/).waitFor()
  await button('Done').click()
  await button('Route unavailable · Retry').waitFor()
  assert.equal(await page.evaluate(() => window.calls.routes.length), 1)
  await page.evaluate(() => { window.failRoute = false })
  await button('Route unavailable · Retry').click()
  await sheet.getByText('8.25 km · ~12 min · Excludes traffic').waitFor()
  assert.equal(await page.evaluate(() => window.calls.routes.length), 2)
  assert.equal(await page.evaluate(() => window.calls.maps), 1)
  // Reopening in the same signed-in session reuses the map, never the previous
  // line, stop overlays, camera or click handler. No reload between these reads.
  const closeMap = async () => {
    await button('Close').click()
    await sheet.waitFor({ state: 'detached' })
    await page.waitForFunction(() => window.calls.mapListeners === 0 && window.calls.activeLines === 0)
    assert.equal(await page.evaluate(() => window.calls.streetView), 0, 'Cleanup must not access Street View')
  }
  const reopen = () => page.getByRole('button', { name: id }).click()
  await closeMap()
  const point = booking.destinationPoint
  delete booking.destinationPoint
  await reopen()
  await pins.first().waitFor({ state: 'attached' })
  assert.deepEqual(await pins.allTextContents(), ['A'])
  assert.equal(await page.evaluate(() => window.calls.maps), 1)
  assert.equal(await page.evaluate(() => window.calls.cameras[0].zoom), 11)
  assert.equal(await page.evaluate(() => window.calls.mapListeners), 1)
  await closeMap()
  booking.destinationPoint = point
  await reopen()
  await pins.nth(1).waitFor({ state: 'attached' })
  assert.deepEqual(await pins.allTextContents(), ['A', 'B'])
  assert.equal(await page.evaluate(() => window.calls.maps), 1, 'Reuse the map across itinerary changes')
  await page.evaluate(() => window.calls.tap(53.54, -113.5, 'sample-landmark'))
  await closeMap()
  await reopen()
  await pins.nth(1).waitFor({ state: 'attached' })
  assert.equal(await page.evaluate(() => window.calls.maps), 2, 'Do not carry over a place popup')
  assert.equal(await page.evaluate(() => window.calls.routes.length), 2, 'Reopening must not call directions')
  await closeMap()
  // The car is its own live overlay. A GPS update leaves all stop pins intact.
  ride.progress = 'scheduled'
  ride.billing = 'open'
  await page.goto(base)
  await page.evaluate(() => { window.failRoute = false })
  await reopen()
  await pins.nth(1).waitFor({ state:'attached' })
  await car.waitFor({state:'attached'})
  assert.equal(await car.count(),1)
  assert.equal(await car.getAttribute('data-vehicle'),'busy')
  assert.match(await car.getAttribute('title'), /Sample Driver/)
  assert.equal(await car.evaluate(el => el.style.left),'280px')
  assert.deepEqual(await pins.allTextContents(),['A','B'])
  assert.deepEqual(await page.evaluate(() => window.calls.fittedPoints),[
    [53.54,-113.51], [53.55,-113.49], [53.51,-113.6],
  ])
  const latest = () => page.evaluate(() => [window.calls.maps,window.calls.routes.length,window.calls.polylines,window.calls.activeLines])
  assert.deepEqual(await latest(),[1,0,0,0])
  const update = async () => {
    const response = page.waitForResponse(r => r.url()===api+'/rides/search')
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
    await response
  }
  assigned.location = {...assigned.location, latitude:53.55,longitude:-113.49}
  await update()
  await page.waitForFunction(() => document.querySelector('.ow-res-canvas [data-vehicle]')?.style.left==='160px')
  assert.equal(await car.getAttribute('data-facing'), null)
  assert.equal(await car.getAttribute('data-tag'), null)
  assert.equal(await car.getAttribute('data-progress'), 'scheduled')
  assert.equal(await car.evaluate(el => getComputedStyle(el, '::before').width), '20px')
  assert.equal(await car.evaluate(el => getComputedStyle(el, '::before').backgroundImage.includes('fleet-cars') ||
    getComputedStyle(el, '::before').backgroundImage.includes('image/svg')), true)
  const end = await pins.nth(1).locator('.ow-pin-dot').boundingBox()
  const gps = await car.boundingBox()
  assert(Math.abs(end.x + end.width / 2 - gps.x - gps.width / 2) <= 0.5)
  assert(Math.abs(end.y + end.height / 2 - gps.y - gps.height / 2) <= 0.5)
  assert.deepEqual(await page.evaluate(() => window.calls.access), [])
  assigned.lastLocation=assigned.location
  delete assigned.location
  await update()
  await sheet.getByText(/Sample Driver · Last known location/).waitFor()
  assert.equal(await car.getAttribute('data-last-known'),'')
  assert.equal(await car.getAttribute('data-vehicle'),'busy')
  delete assigned.lastLocation
  await update()
  await sheet.getByText(/Sample Driver · Location unavailable/).waitFor()
  assert.equal(await car.count(),0)
  ride.driverId='D2'
  ride.progress='in_progress'
  ride.version++
  await update()
  await sheet.getByText(/Unrelated Driver · Location updated/).waitFor()
  assert.equal(await car.count(),1)
  assert.equal(await car.getAttribute('data-vehicle'),'available')
  assert.equal(await car.getAttribute('data-progress'), 'in_progress')
  assert.equal(await car.evaluate(el => getComputedStyle(el,'::before').backgroundPositionX), '100%')
  ride.progress='completed'
  ride.version++
  await update()
  await car.waitFor({state:'detached'})
  assert.deepEqual(await latest(),[1,0,0,0])
  assert.deepEqual(await pins.allTextContents(),['A','B'])
  await closeMap()
  ride.progress='canceled'
  await reopen()
  await pins.nth(1).waitFor({state:'attached'})
  assert.equal(await car.count(),0)
  await closeMap()
  ride.progress='arrived'
  // Even an old settings response cannot reactivate the retired service.
  const retired = []
  await page.route(/\/api\/dispatch\/(places|streets|route)$/, r => {
    retired.push(r.request().url())
    return r.abort()
  })
  await page.route(api + '/settings', async r => {
    const settings = await (await r.fetch()).json()
    await r.fulfill({json: {...settings, useLocalMaps: true}})
  })
  await open()
  await pins.nth(1).waitFor({state:'attached'})
  await car.waitFor()
  assert.deepEqual(await pins.allTextContents(), ['A','B'])
  assert.deepEqual(await latest(), [1,0,0,0])
  await button('Estimate distance and duration').click()
  await button('Route unavailable · Retry').waitFor()
  assert.deepEqual(await latest(), [1,1,0,0])
  assert.deepEqual(retired, [], 'A Google failure must never trigger another provider')
  await page.evaluate(() => { window.failRoute = false })
  await button('Route unavailable · Retry').click()
  await sheet.getByText('8.25 km · ~12 min · Excludes traffic').waitFor()
  assert.deepEqual(await latest(), [1,2,0,0])
  assert.deepEqual(retired, [])
  assert(requests.length >= 4 && requests.every((m) => m === 'GET'))
  console.log('Active trip maps kept A, B and a separate assigned driver through GPS and status changes. Completed and canceled rides hid it.')
}

async function checkSavedPlaces(page, base, pickup) {
  // Only the disposable integration fleet can receive a synthetic booking.
  assert.equal(base, 'http://127.0.0.1:18190')
  const api = base + '/api/dispatch/rides'
  const draft = page.getByRole('dialog', {name: 'New Booking'})
  const selected = 'Northgate Centre, 137 Avenue NorthWest, Edmonton, AB'
  const west = 'West Edmonton Mall, 170 Street Northwest, Edmonton, AB'
  let municipalSearches = 0
  await page.route(base + '/api/dispatch/places', r => {
    municipalSearches++
    return r.abort()
  })
  await pickup.fill('North Ga')
  const matches = draft.getByRole('listbox').getByRole('option')
  await matches.first().waitFor()
  assert.equal(await matches.count(), 5)
  assert.equal(await matches.first().locator('strong').innerText(), 'Northga')
  assert.equal(await matches.nth(1).locator('strong').innerText(), 'Northga')
  assert.equal(await matches.nth(2).locator('strong').innerText(), 'North Ga')
  assert.equal(await pickup.evaluate(el => getComputedStyle(el).borderTopColor), 'rgb(0, 207, 0)')
  assert(await draft.getByRole('img', { name: 'Google Maps' }).isVisible())
  await matches.first().click()
  await waitAddress(pickup, selected)
  assert.equal(await pickup.inputValue(), selected)
  assert.equal(await pickup.evaluate(el => el.scrollLeft), 0)
  await draft.getByLabel('First Name *').fill('Fictional')
  await draft.getByLabel('Last Name *').fill('Navigator')
  await draft.getByLabel(/^Phone( \*)?$/).first().fill('7805550199')
  const posted = page.waitForResponse(r => r.url() === api && r.request().method() === 'POST')
  await draft.getByRole('button', {name:'Book Ride',exact:true}).click()
  await page.waitForFunction(() => !!window.releaseRoute)
  await draft.getByText('Saving…', {exact:false}).waitFor()
  await page.evaluate(() => window.releaseRoute())
  const reply = await posted
  assert.equal(reply.status(), 200)
  const write = reply.request().postDataJSON()
  assert.deepEqual(write.routeEstimate, { source: 'google', distanceMeters: 9750, durationMinutes: 14 })
  assert(write.driverId && !write.booking.distanceMeters && !write.booking.durationMinutes)
  const { id } = await reply.json()
  await draft.waitFor({state:'detached'})
  await page.getByLabel('Search rides').fill(id)
  await page.getByRole('row').filter({hasText:id}).getByText(selected,{exact:true}).waitFor()
  const read = async () => (await page.context().request.get(api + '/' + id)).json()
  const ride = await read()
  assert.equal(ride.plannedDrive, undefined)
  assert(!ride.booking.distanceMeters && !ride.booking.durationMinutes, 'Routes measurements are not saved')
  assert.equal(ride.fare.charges.total, 3308)
  assert(ride.fare.routePriced && !ride.reviewFare && !ride.fare.pendingEstimate)
  assert.equal(ride.events.length, 1)
  assert.equal(ride.booking.pickupPlaceId, 'POI_0')
  assert.equal(ride.booking.pickup, selected)
  assert.deepEqual(ride.booking.landmarkIds, [])
  assert.equal(ride.booking.destinationPlaceId, 'place_c')
  assert.equal(ride.booking.stops[0].placeId, 'place_b')
  assert.equal(ride.booking.destination, 'South sample street, Edmonton')
  assert.deepEqual(ride.placePoints.map(p => p.placeId).sort(), ['POI_0','place_b','place_c'])
  assert(ride.placePoints.every(p => p.longitude === -113.49 && Date.parse(p.fetchedAt)))
  assert.deepEqual(ride.placePoints.map(p => [p.placeId, p.latitude]).sort(), [
    ['POI_0',53.55], ['place_b',53.54], ['place_c',53.53],
  ])
  assert(!ride.booking.pickupPoint && !ride.booking.destinationPoint, 'Places must never set zone pins')
  assert(!JSON.stringify(ride.events).includes('Northgate Centre'))
  await page.reload()
  await page.getByLabel('Search rides').fill(id)
  const row = page.getByRole('row').filter({hasText:id})
  await row.getByText(selected, {exact:true}).waitFor()
  assert.equal(await row.locator('[data-column="Pick-Up"]').getAttribute('title'), selected)
  await page.getByRole('button', {name:id, exact:true}).click()
  const sheet = page.getByRole('dialog', {name:'Reservation',exact:true})
  const field = sheet.getByRole('combobox', {name:'Pickup Location *',exact:true})
  await sheet.locator('.ow-route-pin').nth(2).waitFor({state:'attached'})
  assert.equal(await field.inputValue(), selected)
  assert.equal(await sheet.getByLabel('Stop 1', {exact:true}).inputValue(), ride.booking.stops[0].address)
  assert.deepEqual(await page.evaluate(() => window.calls.lookups), [])
  assert.equal(await page.evaluate(() => window.calls.routes.length), 0)
  const update = sheet.getByRole('button', {name:'Update',exact:true})
  assert(await update.isDisabled(), 'A label refresh is not an edit')
  await sheet.getByRole('button', {name: 'Swap pickup and destination'}).click()
  assert(await update.isEnabled())
  assert.equal(await sheet.getByLabel('Destination', {exact:true}).inputValue(), selected)
  await sheet.getByRole('button', {name: 'Swap pickup and destination'}).click()
  assert(await update.isDisabled())
  await field.fill('Manual address change')
  await sheet.getByRole('button', {name: 'Restore saved pickup'}).click()
  assert.equal(await field.inputValue(), selected)
  assert(await update.isDisabled())
  await field.fill('Independent driver entrance')
  await update.click()
  await sheet.waitFor({state:'detached'})
  const changed = await read()
  assert.equal(changed.booking.pickup, 'Independent driver entrance')
  assert(!changed.booking.pickupPlaceId && !changed.booking.landmarkIds?.length)
  assert.deepEqual(changed.placePoints.map(p => p.placeId).sort(), ['place_b','place_c'])
  assert(changed.reviewFare && changed.fare.pendingEstimate && !changed.fare.routePriced)
  await page.getByRole('button', {name:id, exact:true}).click()
  await sheet.getByText(/Fare pending/).waitFor()
  await page.evaluate(() => { window.failRoute = true })
  await field.fill('North')
  await sheet.getByRole('option', { name: 'North sample street, Edmonton' }).click()
  assert.equal(await field.inputValue(), 'North sample street, Edmonton')
  assert.equal(await sheet.getByLabel(/address for the driver/i).count(), 0)
  await sheet.getByRole('button', {name:'Route unavailable · Retry'}).waitFor()
  await update.click()
  await sheet.waitFor({state:'detached'})
  assert((await read()).fare.pendingEstimate)
  await page.evaluate(() => { window.failRoute = false })
  await page.getByRole('button', {name:id,exact:true}).click()
  await sheet.getByRole('button', {name:'Review estimate',exact:true}).click()
  await sheet.getByText('Estimated CAD $28.88').waitFor()
  assert((await read()).fare.pendingEstimate, 'Opening the quote cannot update the booking')
  await sheet.getByRole('button', {name:'Save fare to trip',exact:true}).click()
  await sheet.waitFor({state:'detached'})
  const recovered = await read()
  assert(!recovered.fare.pendingEstimate && !recovered.reviewFare)
  assert.equal(recovered.fare.charges.total, 2888)
  // Pick two businesses, including a prediction without the street number.
  // Save both selected labels exactly, even if Place Details returns a different street number.
  await page.getByRole('button', {name:id, exact:true}).click()
  await field.fill('West edmon')
  await sheet.getByRole('option', {name:/West Edmonton Mall/}).first().click()
  await waitAddress(field, west)
  assert.equal(await field.inputValue(), west)
  const destination = sheet.getByRole('combobox', {name:'Destination',exact:true})
  await destination.fill('North Ga')
  await sheet.getByRole('listbox').getByRole('option').first().click()
  await waitAddress(destination, selected)
  assert.equal(await destination.inputValue(), selected)
  assert.equal(await sheet.getByText('Driver location labels',{exact:true}).count(), 0)
  await update.click()
  await sheet.waitFor({state:'detached'})
  const updated = await read()
  assert.equal(updated.booking.pickup, west)
  assert.equal(updated.booking.destination, selected)
  assert.equal(updated.booking.pickupPlaceId, 'POI_west')
  assert.equal(updated.booking.destinationPlaceId, 'POI_0')
  assert.deepEqual(updated.booking.landmarkIds, [])
  assert.equal(municipalSearches, 0)
  assert.deepEqual(updated.placePoints.map(p => [p.placeId,p.latitude,p.longitude]).sort(), [
    ['POI_0',53.55,-113.49], ['POI_west',53.52,-113.61], ['place_b',53.54,-113.49],
  ])
  await page.reload()
  await page.getByLabel('Search rides').fill(id)
  await row.getByText(west,{exact:true}).waitFor()
  await row.getByText(selected,{exact:true}).waitFor()
  assert.equal(await row.locator('[data-column="Pick-Up"]').getAttribute('title'), west)
  assert.equal(await row.locator('[data-column="Drop-Off"]').getAttribute('title'), selected)
  await page.getByRole('button', {name:id,exact:true}).click()
  await sheet.locator('.ow-route-pin').nth(2).waitFor({state:'attached'})
  assert.equal(await field.inputValue(), west)
  assert.equal(await destination.inputValue(), selected)
  assert.deepEqual(await page.evaluate(() => window.calls.pinLookups), [], 'Selected labels and saved pins survive a reload without Place Details')
  assert(await update.isDisabled())
  await sheet.getByRole('button', {name:'Actions', exact:true}).click()
  await sheet.getByRole('button', {name:'Pricing & stops', exact:true}).click()
  await sheet.getByRole('button', {name:'Edit route pins', exact:true}).click()
  await sheet.locator('.ow-res-map .ow-route-pin').nth(2).waitFor({state:'attached'})
  assert.deepEqual(await page.evaluate(() => [window.calls.pinLookups, window.calls.routes]), [[], []])
  await sheet.getByRole('button', {name:'Hide pin editor', exact:true}).click()
  await sheet.getByRole('button', {name:'Close',exact:true}).last().click()
  await sheet.waitFor({state:'detached'})
  console.log('Anonymous quotes, automatic driving estimates, early submit, route edits and pending fare recovery passed.')
}

export async function checkMaps(context, base) {
  assert.equal(base, 'http://127.0.0.1:18190')
  const page = await context.newPage()
  const external = []
  const errors = []
  await prepareMaps(page, base, external, errors)
  await page.goto(base + '/')
  const button = (name) => page.getByRole('button', { name, exact: true })
  await button('New Booking').click()
  const pickup = page.getByLabel('Pickup Location *', { exact: true })

  assert.equal(await button('Use local map').count(), 0)
  await page.getByPlaceholder('Search Google Maps for pickup').waitFor()
  const destination = page.getByLabel('Destination', { exact: true })
  await pickup.focus()
  assert.deepEqual(await page.evaluate(() => window.calls.libraries), [])
  await pickup.fill('No matches')
  await page.getByText('No matches. You can still enter an address.').waitFor()
  await pickup.fill('Fail lookup')
  await page.getByText(/Google search unavailable/).waitFor()
  await pickup.press('Escape')
  async function choose(input, name, keyboard = false) {
    await input.fill(name)
    const option = page.getByRole('option', { name: name + ' sample street, Edmonton' })
    await option.waitFor()
    if (keyboard) {
      await input.press('ArrowDown')
      await input.press('Enter')
    } else await option.click()
    await option.waitFor({ state: 'detached' })
  }
  for (const civic of ['112 Centre', '22-84 North']) {
    await choose(pickup, civic)
    assert.equal(await pickup.inputValue(), civic + ' sample street, Edmonton')
  }
  await choose(pickup, 'North', true)
  assert.equal(await pickup.inputValue(), 'North sample street, Edmonton')
  assert.equal(await page.getByLabel(/address for the driver/i).count(), 0)
  assert.equal(await page.evaluate(() => window.calls.routes.length), 0)
  await page.evaluate(() => { window.holdRoute = true })
  await choose(destination, 'South')
  assert.equal(await destination.inputValue(), 'South sample street, Edmonton')
  const draft = page.getByRole('dialog', { name: 'New Booking' })
  const estimate = page.getByRole('dialog', { name: 'Fare estimate' })
  await page.waitForFunction(() => !!window.releaseRoute)
  await draft.getByLabel('Override pricing').check()
  await draft.getByLabel('Rate type').selectOption('custom')
  for (const [label, value] of Object.entries({
    'Base Fare': '5', 'Minimum Fare': '0', 'Distance Rate': '2', 'Duration Rate': '0.50',
    'Tax (%)': '5', 'Default Tip (%)': '0',
  })) await draft.getByLabel(label, { exact: true }).fill(value)
  assert.equal(await draft.getByLabel('First Name *').inputValue(), '')
  const quote = async (first) => {
    const response = page.waitForResponse(r => r.url() === base + '/api/dispatch/quote')
    await button('Get Quote').click()
    if (first) {
      await estimate.getByText('Finding driving distance and time…').waitFor()
      await page.evaluate(() => { window.releaseRoute(); delete window.releaseRoute })
    }
    const reply = await response
    assert.equal(reply.status(), 200)
    const payload = reply.request().postDataJSON()
    for (const key of ['guest', 'customerId', 'driverId', 'internalNotes', 'customerNotes', 'driverNotes', 'answers']) {
      assert(!(key in payload), 'Quote must omit ' + key)
    }
    assert.deepEqual([payload.distanceMeters, payload.durationMinutes], [8250, 12])
    await estimate.getByText('8.25 km · 12 min').waitFor()
    await estimate.getByText('Estimated CAD $28.88').waitFor()
    await button('Done').click()
  }
  await quote(true)
  await draft.getByLabel('Internal Notes').fill('Only for dispatch')
  await draft.getByLabel('Email', { exact: true }).fill('unfinished')
  await quote(false)
  assert.equal(await page.evaluate(() => window.calls.routes.length), 1)
  assert.equal(await page.evaluate(() => window.calls.maps ?? 0), 0)
  await draft.getByLabel('Email', { exact: true }).fill('')
  const assignment = draft.getByRole('combobox', {name:'Driver',exact:true})
  await assignment.click()
  await draft.getByRole('listbox', { name:'Choose a driver' }).getByRole('option').nth(1).click()
  assert(await assignment.inputValue())
  await button('Book Ride').click()
  await draft.locator('input:invalid:focus').waitFor()
  await page.evaluate(() => { window.routeMeters = 9750; window.routeMillis = 810000 })
  await button('+ Add stop').click()
  await choose(page.getByLabel('Stop 1', { exact: true }), 'Center')
  await button('+ Add stop').click()
  await choose(page.getByLabel('Stop 2', { exact: true }), 'West')
  await button('Move stop 2 up').click()
  assert.equal(await page.getByLabel('Stop 1', { exact: true }).inputValue(), 'West sample street, Edmonton')
  await button('Remove stop 1').click()
  assert.equal(await page.getByLabel('Stop 1', { exact: true }).inputValue(), 'Center sample street, Edmonton')
  await page.getByText('9.75 km · ~14 min · Excludes traffic').waitFor()
  const routeCalls = await page.evaluate(() => window.calls.routes.length)
  assert(routeCalls >= 2)
  assert.equal(await button('Preview driving route').count(),0)
  assert.equal(await draft.getByText(/Manual estimate|Edit measurements/).count(),0)
  assert.equal(await draft.locator('.ow-route-pin,canvas').count(),0)
  const calls = await page.evaluate(() => window.calls)
  assert.equal(calls.polylines, 0)
  assert.equal(calls.maps??0,0)
  assert.deepEqual(calls.countries, ['ca'])
  assert.equal(calls.routes.length, routeCalls)
  const request = calls.routes.at(-1)
  assert.deepEqual(request.fields,['distanceMeters','durationMillis'])
  assert.deepEqual(request.origin, { lat: 53.55, lng: -113.49 })
  assert.deepEqual(request.intermediates, [{ location: { lat: 53.54, lng: -113.49 } }])
  assert.deepEqual(request.destination, { lat: 53.53, lng: -113.49 })
  assert.equal(request.travelMode, 'DRIVING')
  assert(!JSON.stringify(request).includes('sample street'))
  for (let n = 2; n <= 8; n++) await button('+ Add stop').click()
  assert(await button('8 stop limit').isDisabled())
  assert.equal(await draft.getByLabel('Stop 9', { exact:true }).count(),0)
  for (let n = 8; n > 1; n--) await button('Remove stop ' + n).click()
  await pickup.fill('Revised pickup')
  await page.getByText('9.75 km · ~14 min · Excludes traffic').waitFor({ state: 'detached' })
  assert.equal(await button('Preview driving route').count(), 0)
  await pickup.press('Tab')
  await page.evaluate(() => { window.holdRoute = true })
  await checkSavedPlaces(page, base, pickup)
  const recovery = await context.browser().newPage({ storageState: await context.storageState() })
  recovery.setDefaultTimeout(12000)
  await prepareMaps(recovery, base, external, errors)
  await checkPlaceRecovery(recovery, base)
  await recovery.close()
  // Playwright's clock is shared by all pages in a context.
  const timing = await context.browser().newPage({ storageState: await context.storageState() })
  timing.setDefaultTimeout(8000)
  await prepareMaps(timing, base, external, errors)
  await checkPlaceTiming(timing, base)
  await timing.close()
  const phone = await context.browser().newPage({
    viewport: { width: 390, height: 740 },
    hasTouch: true,
    isMobile: true,
    storageState: await context.storageState(),
  })
  phone.setDefaultTimeout(12000)
  await prepareMaps(phone, base, external, errors)
  await checkTouchPlaces(phone, base)
  await phone.close()
  const selection = await context.browser().newPage({
    viewport: { width: 393, height: 852 }, hasTouch: true, isMobile: true,
    storageState: await context.storageState(),
  })
  selection.setDefaultTimeout(12000)
  await prepareMaps(selection, base, external, errors)
  await checkSelectedAddresses(selection, base)
  await selection.close()
  const saved = await context.newPage()
  saved.setDefaultTimeout(12000)
  await prepareMaps(saved, base, external, errors)
  await checkReservationMap(saved, base)
  await saved.close()
  const fleet = await context.newPage()
  await prepareMaps(fleet, base, external, errors)
  await fleet.route(base + '/api/dispatch/members', (r) => r.fulfill({ json: {
    members: ['D2', 'D3', 'D1'].map(id => ({
      id, username: 'sample-' + id, role: 'driver', disabled: false, pending: false, version: 1,
      profile: { name: 'Driver', lastName: id, reference: id },
    })),
  } }))
  const resume=Promise.withResolvers()
  let profileReads=0
  await fleet.route(base + '/api/dispatch/drivers/*', async r=>{
    const id=new URL(r.request().url()).pathname.split('/').at(-1)
    profileReads++
    await resume.promise
    return r.fulfill({json:{id,username:'sample-'+id,role:'driver',disabled:false,pending:false,version:1,
      profile:{name:'Driver',lastName:id,reference:id},details:{},vehicleId:'',photo:''}})
  })
  await fleet.route(base + '/api/dispatch/rides/search', async (r) => {
    const response = await r.fetch()
    const board = await response.json()
    board.drivers = [
      {
        id: 'D1',
        name: 'Driver D1',
        vehicle: 'Car',
        online: true,
        location: { latitude: 53.54, longitude: -113.49, sampledAt: '2026-12-27T03:00:00Z' },
      },
      {id:'D2',name:'Driver D2',vehicle:'Van',online:false,lastLocation:{latitude:53.55,longitude:-113.48,sampledAt:'2026-12-27T02:00:00Z'}},
      {
        id: 'D3', name: 'Driver D3', vehicle: 'Bus', online: true, busy: true,
        location: { latitude: 53.56, longitude: -113.5, sampledAt: '2026-12-27T03:00:00Z' },
      },
      { id: 'D4', name: 'Driver D4', online: true },
      { id: 'D5', name: 'Driver D5', online: true,
        lastLocation: { latitude: 53.51, longitude: -113.51, sampledAt: '2026-12-27T01:00:00Z' } },
    ]
    await r.fulfill({ json: board })
  })
  await fleet.goto(base + '/#/map')
  const target = fleet.getByRole('region', { name: 'Driver locations' })
  const marker = target.getByRole('button', { name: 'Driver D1 · Car' })
  const gray = target.getByRole('button', { name: /Driver D2 · Van · Last known/ })
  const busy = target.getByRole('button', { name: /Driver D3 · Bus · Busy/ })
  async function checkCars() {
    assert.equal(await marker.getAttribute('data-vehicle'), 'available')
    assert.equal(await gray.getAttribute('data-vehicle'), 'last')
    assert.equal(await busy.getAttribute('data-vehicle'), 'busy')
    const stale = target.getByRole('button', { name: /Driver D5 · Available · Last known/ })
    assert.equal(await stale.getAttribute('data-vehicle'), 'available')
    assert.equal(await stale.evaluate(el => getComputedStyle(el).borderStyle), 'dashed')
    assert.equal(await target.locator('[data-vehicle]').count(), 4, 'No marker without GPS')
    for (const car of [marker, busy, stale]) {
      assert.equal(await car.evaluate(el => parseFloat(getComputedStyle(el,'::before').backgroundPositionX)), 0)
    }
    assert.equal(await busy.evaluate(el => getComputedStyle(el,'::after').backgroundColor), 'rgb(237, 131, 31)')
    const size = await marker.evaluate(async el => {
      const car = getComputedStyle(el, '::before')
      const sprite = new Image()
      sprite.src = car.backgroundImage.slice(5, -2)
      await sprite.decode()
      return [el.offsetWidth, el.offsetHeight, car.width, car.height, sprite.naturalWidth, sprite.naturalHeight]
    })
    assert.deepEqual(size, [44, 44, '20px', '39px', 100, 39])
  }
  await checkCars()
  async function checkProfile(id) {
    const profile = fleet.getByRole('dialog', { name: 'Driver: Driver '+id, exact: true })
    await profile.getByRole('button', { name: 'Public Profile' }).waitFor()
    assert.equal(await profile.getAttribute('data-side'), 'right')
    assert.equal(await profile.getByLabel('Last name').inputValue(), id)
    await profile.locator('.fleet-canvas [data-rendered=true]').waitFor()
    await profile.getByRole('button', { name: 'Details', exact: true }).click()
    assert.equal(await profile.getByLabel('Keycloak username').inputValue(), 'sample-' + id)
    await profile.getByRole('button', { name: 'Cancel', exact: true }).click()
    await profile.waitFor({state:'detached'})
    assert.equal(new URL(fleet.url()).hash, '#/map')
  }
  await fleet.emulateMedia({reducedMotion:'no-preference'})
  await fleet.evaluate(()=>{
    window.entries=0
    document.addEventListener('animationstart',e=>{if(e.animationName==='ow-slide-in'&&e.target.matches('dialog'))window.entries++})
  })
  await marker.click()
  const loading=fleet.getByRole('dialog',{name:'Driver: Driver D1',exact:true})
  await loading.getByText('Loading driver…').waitFor()
  const same=await loading.elementHandle()
  await loading.evaluate(async el=>Promise.all(el.getAnimations().map(a=>a.finished)))
  resume.resolve()
  await loading.getByRole('button',{name:'Public Profile'}).waitFor()
  assert(await same.evaluate(el=>el.isConnected && el===document.querySelector('dialog[open]')))
  assert.equal(await fleet.evaluate(()=>window.entries),1)
  assert.equal(profileReads,1)
  await checkProfile('D1')
  await checkRoadMap(fleet)
  await fleet.getByRole('button', { name: 'View rides' }).waitFor()
  assert.equal(await marker.getAttribute('aria-pressed'), 'true')
  await fleet.getByRole('checkbox', { name: /Auto-refresh/ }).uncheck()
  assert.equal(await fleet.evaluate(() => window.calls.pans), 1)
  await fleet.getByRole('button', { name: 'Zoom to Fit' }).click()
  // The profile has its own compact map. Closing it preserves the fleet instance.
  assert.equal(await fleet.evaluate(() => window.calls.maps), 2)
  await busy.click()
  const next = fleet.getByRole('dialog', { name: 'Driver: Driver D3', exact: true })
  await next.locator('[data-vehicle="busy"]').waitFor()
  assert.equal(await next.locator('[data-vehicle]').count(), 1)
  await checkProfile('D3')
  assert.equal(await fleet.evaluate(() => window.calls.maps), 2, 'Reuse the separate compact driver map')
  assert.equal(await fleet.getByRole('button', { name: 'Use local map' }).count(), 0)
  const settingsPath = base + '/api/dispatch/settings'
  const dispatcher = async (route) => {
    const settings = await (await route.fetch()).json()
    await route.fulfill({ json: { ...settings, dispatchOnly: true } })
  }
  await fleet.route(settingsPath, dispatcher)
  await fleet.reload()
  await marker.waitFor()
  await fleet.locator('.map-driver').filter({ hasText: 'Driver D1' }).click()
  const profile = fleet.getByRole('dialog', { name: 'Driver: Driver D1', exact: true })
  await profile.getByRole('button', { name: 'Public Profile' }).waitFor()
  assert.equal(await profile.getAttribute('data-side'), 'right')
  assert(await profile.getByLabel('Last name').isEditable())
  await profile.getByRole('button', { name: 'Details', exact: true }).click()
  assert(await profile.getByLabel('Keycloak username').evaluate(n=>n.readOnly))
  assert(await profile.getByRole('button',{name:'Save',exact:true}).isDisabled())
  await fleet.keyboard.press('Escape')
  await profile.waitFor({state:'detached'})
  await fleet.unroute(settingsPath, dispatcher)
  await fleet.reload()
  await marker.waitFor()
  await fleet.route(base + '/api/dispatch/pricing', r => r.fulfill({json:{rules:[
    {id:'example',kind:'service',version:1,archived:false,data:{name:'Example',capacity:4,defaultPayment:'External',
      rates:{mode:'flat',base:1000,waiting:0,tax:0,tip:0,grace:0},coverageZone:'central'}},
    {id:'central',kind:'zone',version:1,archived:false,data:{name:'Central',regions:[{points:[
      {latitude:53.55,longitude:-113.52},{latitude:53.56,longitude:-113.48},{latitude:53.52,longitude:-113.47},
    ]}]}},
  ]}}))
  await fleet.goto(base+'/#/pricing/serviceLevels/example')
  await fleet.reload()
  const area = fleet.locator('.service-coverage .zone-google [data-rendered="true"]')
  await area.waitFor()
  await checkRoadMap(fleet)
  assert(await fleet.evaluate(()=>window.calls.polygons>0))
  for (const width of [1280,390]) {
    await fleet.setViewportSize({width,height:820})
    const size=await area.boundingBox()
    assert(size.width>200 && size.height>260)
  }
  await fleet.setViewportSize({width:1280,height:820})
  const beforeZones = await fleet.evaluate(() => window.calls.maps)
  await fleet.goto(base+'/#/pricing/zones')
  await fleet.getByRole('button',{name:'Add Zone',exact:true}).click()
  await fleet.locator('.zone-google [data-rendered="true"]').waitFor()
  assert.equal(await fleet.evaluate(() => window.calls.maps), beforeZones)
  assert.equal(await fleet.evaluate(() => window.calls.mapListeners), 2)
  await checkRoadMap(fleet)
  await drawTestZone(fleet)
  assert.equal(await fleet.getByRole('button', { name: 'Local map', exact: true }).count(), 0)
  await fleet.close()
  const settings = await context.newPage()
  await prepareMaps(settings, base, external, errors)
  await settings.goto(base + '/#/settings/integrations')
  const sample = settings.getByRole('button', { name: 'Preview Google Maps' })
  await sample.waitFor()
  assert.deepEqual(await settings.evaluate(() => window.calls.libraries), [])
  await sample.click()
  await settings.locator('.settings-map .ow-route-pin').nth(1).waitFor()
  await checkRoadMap(settings)
  assert.deepEqual(await settings.evaluate(() => window.calls.routes), [])
  assert(await settings.getByRole('button', { name: 'Save changes' }).isDisabled())
  await settings.getByRole('button', { name: 'Hide map preview' }).click()
  assert.equal(await settings.locator('.settings-map').count(), 0)
  await settings.evaluate(() => { window.failMapDraw = true })
  await sample.click()
  const retryMap = settings.getByRole('button', { name: 'Map unavailable · Retry' })
  await retryMap.waitFor()
  await settings.evaluate(() => { window.failMapDraw = false })
  await retryMap.click()
  await settings.locator('.settings-map .ow-route-pin').nth(1).waitFor()
  assert.equal(await settings.evaluate(() => window.calls.maps), 2, 'Discard a failed map before retrying')
  assert.equal(await settings.evaluate(() => window.calls.routes.length), 0)
  await settings.close()
  assert.deepEqual(external, [])
  assert.deepEqual(errors, [])
  await page.close()
  console.log(
    'Inline Places, gray last-known markers and zone drawing passed with simulated Maps. Route requests preserved stop order and omitted free text. No external traffic.',
  )
}
