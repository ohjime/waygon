import assert from 'node:assert/strict'

// The test fleet has no Maps key. Exercise the opt-in UI and the client
// adapter with a browser-local library. Do not contact Google or send PII.
export function fakeMaps() {
  const calls = (window.calls = { libraries: [], routes: [], polylines: 0, pans: 0 })
  calls.lookups = []
  const AutocompleteSuggestion = {
    async fetchAutocompleteSuggestions({ input, includedRegionCodes }) {
      calls.lookups.push(input)
      calls.countries = includedRegionCodes
      if (input === 'Fail lookup') throw new Error('Unavailable')
      if (input === 'No matches') return { suggestions: [] }
      if (input === 'Delayed' && !window.finishLookup) {
        await new Promise((resolve) => { window.finishLookup = resolve })
        return { suggestions: [] }
      }
      const landmark = ['Edmonton City Hall', 'Art Gallery of Alberta', 'Royal Alberta Museum'].find(
        (name) => name.startsWith(input),
      )
      if (landmark) {
        return {
          suggestions: ['', ' East', ' West', ' North', ' South'].map((suffix, i) => ({
            placePrediction: {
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
    constructor({ id }) {
      this.id = id
    }
  }
  const Route = {
    async computeRoutes(request) {
      if (request.fields.some((f) => f.includes('.')))
        throw new Error('The Route class only accepts top-level fields')
      calls.routes.push(request)
      return {
        routes: [
          {
            distanceMeters: 8250,
            durationMillis: 661000,
            viewport: {},
            path: [{}, {}],
            warnings: ['Synthetic directions'],
            legs: [{ startLocation: {}, endLocation: {} }, { endLocation: {} }],
            createPolylines: () => [
              {
                setMap: () => {
                  calls.polylines++
                },
              },
            ],
          },
        ],
      }
    },
  }
  class Map {
    constructor(el) {
      calls.maps = (calls.maps || 0) + 1
      el.setAttribute('data-rendered', 'true')
      this.parent = el
    }
    addListener(type,cb){
      if(type==='click')calls.tap=(lat,lng)=>cb({latLng:{lat:()=>lat,lng:()=>lng}})
      return {remove(){}}
    }
    getZoom(){return 11}
    getCenter(){return {lat:()=>53.55}}
    setOptions(){}
    fitBounds() {}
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
      if(options.center)calls.corners=(calls.corners||0)+1
      if(options.paths)calls.polygons=(calls.polygons||0)+1
    }
    addListener(type,cb){if(type==='click')calls.finish=cb}
    setMap(){}
    setRadius(){}
  }
  class LatLngBounds {
    isEmpty(){return !this.center}
    extend(p) {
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
      if (m) this.onAdd()
      else this.onRemove()
    }
    getPanes() {
      return { overlayMouseTarget: this.map.parent, overlayLayer: this.map.parent }
    }
    getProjection() {
      return { fromLatLngToDivPixel: (p) => ({ x: p?.lat === 53.55 ? 160 : p?.lat === 53.56 ? 220 : 100, y: 100 }) }
    }
  }
  window.google = {
    maps: {
      importLibrary: async (name) => {
        calls.libraries.push(name)
        return {
          AutocompleteSuggestion,
          Place,
          Route,
          Map,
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

async function prepareMaps(page, base, external, errors) {
  page.on('pageerror', (e) => errors.push(e.name))
  await page.route('**/*', (r) => {
    const url = new URL(r.request().url())
    if (url.origin === base) return r.continue()
    external.push(url.origin)
    return r.abort()
  })
  await page.route(base + '/api/dispatch/maps', (r) =>
    r.fulfill({ json: { browserKey: 'fixture-local-only' } }),
  )
  await page.addInitScript(fakeMaps)
}

async function checkTouchPlaces(page, base) {
  await page.goto(base)
  const button = (name) => page.getByRole('button', { name, exact: true })
  await button('New Booking').tap()
  await button('Use local map').waitFor()
  await button('+ Add stop').tap()
  const linked = page.getByText('Linked', { exact: true })
  const field = (name) => page.getByRole('combobox', { name, exact: true })
  async function choose(label, query) {
    const input = field(label)
    await input.tap()
    // Start at the drawer's lower edge, where the footer can hide results.
    await input.evaluate((el) => el.scrollIntoView({ block: 'end' }))
    await page.keyboard.type(query)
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
    assert.equal(await input.inputValue(), query)
  }
  // Model the reduced space above a keyboard, then restore the full height.
  await page.setViewportSize({ width: 390, height: 430 })
  await choose('Pickup Location *', 'Edmonton City H')
  await choose('Stop 1', 'Art Gallery of Al')
  await page.setViewportSize({ width: 390, height: 740 })
  await choose('Destination', 'Royal Alberta Mu')
  assert.equal(await linked.count(), 3)
  await button('Preview driving route').waitFor()
  await field('Destination').press('Backspace')
  assert.equal(await linked.count(), 2)
  assert.equal(await button('Preview driving route').count(), 0)
}

async function checkPlaceRecovery(page, base) {
  // A temporary settings failure must not force a reload and lose the draft.
  const settings = Promise.withResolvers()
  await page.route(base + '/api/dispatch/maps', async (route) => {
    await settings.promise
    await route.fallback()
  }, { times: 1 })
  await page.route(base + '/api/dispatch/maps', (route) => route.fulfill({ status: 503 }), { times: 1 })
  await page.route(base + '/api/dispatch/places', (route) =>
    route.fulfill({ json: { places: [{ address: 'Edmonton sample road' }] } }),
  )
  await page.route(base + '/api/dispatch/places', (route) => route.fulfill({ status: 503 }), { times: 1 })
  await page.clock.install()
  await page.goto(base)
  const button = (name) => page.getByRole('button', { name, exact: true })
  await button('New Booking').click()
  const pickup = page.getByLabel('Pickup Location *', { exact: true })
  await pickup.fill('Ed')
  await button('Retry map settings').click()
  assert.equal(await pickup.inputValue(), 'Ed')
  await pickup.fill('Edm')
  await page.getByText(/Search unavailable/).waitFor()
  await button('Retry search').click()
  await page.getByRole('option', { name: 'Edmonton sample road' }).waitFor()
  await pickup.press('ArrowDown')
  assert(await pickup.getAttribute('aria-activedescendant'))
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
  await page.getByText(/Google Maps · Royal Alberta Museum South/).waitFor()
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

  const local = button('Use local map')
  await local.waitFor()
  const destination = page.getByLabel('Destination', { exact: true })
  await pickup.focus()
  assert.deepEqual(await page.evaluate(() => window.calls.libraries), [])
  await pickup.fill('No matches')
  await page.getByText('No matches. You can still enter an address.').waitFor()
  await pickup.fill('Fail lookup')
  await page.getByText(/Google search unavailable/).waitFor()
  await pickup.press('Escape')
  await local.click()
  await button('Google Maps').click()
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
  assert.equal(await pickup.inputValue(), 'North')
  await page.getByText(/Google Maps · North sample/).waitFor()
  await choose(destination, 'South')
  assert.equal(await destination.inputValue(), 'South sample street, Edmonton')
  await button('+ Add stop').click()
  await choose(page.getByLabel('Stop 1', { exact: true }), 'Center')
  await button('+ Add stop').click()
  await choose(page.getByLabel('Stop 2', { exact: true }), 'West')
  await button('Move stop 2 up').click()
  assert.equal(await page.getByLabel('Stop 1', { exact: true }).inputValue(), 'West sample street, Edmonton')
  await button('Remove stop 1').click()
  assert.equal(await page.getByLabel('Stop 1', { exact: true }).inputValue(), 'Center sample street, Edmonton')
  assert.deepEqual(await page.evaluate(() => window.calls.routes), [])
  await button('Preview driving route').click()
  await page.getByText('8.25 km · ~12 min · No traffic').waitFor()
  await page.locator('.ow-route-pin').nth(2).waitFor({ state: 'attached' })
  assert.deepEqual(await page.locator('.ow-route-pin').allTextContents(), ['A', '1', 'B'])
  const calls = await page.evaluate(() => window.calls)
  assert.equal(calls.polylines, 1)
  assert.deepEqual(calls.countries, ['ca'])
  assert.equal(calls.routes.length, 1)
  const [request] = calls.routes
  assert(request.fields.includes('legs'))
  assert.equal(request.origin.id, 'place_a')
  assert.deepEqual(request.intermediates, [{ location: { id: 'place_b' } }])
  assert.equal(request.destination.id, 'place_c')
  assert.equal(request.travelMode, 'DRIVING')
  assert(!JSON.stringify(request).includes('sample street'))
  await pickup.fill('Revised pickup')
  await page.getByText('Synthetic directions').waitFor({ state: 'detached' })
  assert.equal(await button('Preview driving route').count(), 0)
  await pickup.press('Tab')
  await local.click()
  const recovery = await context.browser().newPage({ storageState: await context.storageState() })
  recovery.setDefaultTimeout(12000)
  await prepareMaps(recovery, base, external, errors)
  await checkPlaceRecovery(recovery, base)
  await recovery.close()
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
  const fleet = await context.newPage()
  await prepareMaps(fleet, base, external, errors)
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
    assert.equal(await target.locator('[data-vehicle]').count(), 3, 'No marker without GPS')
    const size = await marker.evaluate(async el => {
      const car = getComputedStyle(el, '::before')
      const sprite = new Image()
      sprite.src = car.backgroundImage.slice(5, -2)
      await sprite.decode()
      return [el.offsetWidth, el.offsetHeight, car.width, car.height, sprite.naturalWidth, sprite.naturalHeight]
    })
    assert.deepEqual(size, [44, 44, '20px', '39px', 60, 39])
  }
  await checkCars()
  await marker.click()
  await fleet.getByRole('button', { name: 'View rides' }).waitFor()
  assert.equal(await marker.getAttribute('aria-pressed'), 'true')
  await fleet.getByRole('checkbox', { name: /Auto-refresh/ }).uncheck()
  assert.equal(await fleet.evaluate(() => window.calls.pans), 1)
  await fleet.getByRole('button', { name: 'Zoom to Fit' }).click()
  assert.equal(await fleet.evaluate(() => window.calls.maps), 1)
  await fleet.getByRole('button', { name: 'Use local map' }).click()
  await fleet.getByRole('button', { name: 'Reset map view' }).waitFor()
  await checkCars()
  await busy.press('Enter')
  await fleet.getByRole('button', { name: 'View rides' }).waitFor()
  assert.equal(await busy.getAttribute('aria-pressed'), 'true')
  await fleet.goto(base+'/#/pricing/zones')
  await fleet.getByRole('button',{name:'Add Zone',exact:true}).click()
  await fleet.locator('.zone-google[data-rendered="true"]').waitFor()
  await fleet.getByRole('button',{name:'Draw New Shape',exact:true}).click()
  for(const [i,[lat,lng]] of [[53.55,-113.52],[53.56,-113.48],[53.52,-113.47]].entries()){
   const n=await fleet.evaluate(([lat,lng])=>{const before=window.calls.corners||0;window.calls.tap(lat,lng);return before},[lat,lng])
   await fleet.waitForFunction(threshold=>window.calls.corners>=threshold,n+i+1)
  }
  await fleet.evaluate(()=>window.calls.finish())
  await fleet.getByRole('button',{name:'Edit Shape 1',exact:true}).waitFor()
  assert.ok(await fleet.evaluate(()=>window.calls.polygons>0))
  await fleet.getByRole('button',{name:'Local map',exact:true}).click()
  await fleet.locator('.zone-map canvas').waitFor()
  await fleet.close()
  assert.deepEqual(external, [])
  assert.deepEqual(errors, [])
  await page.close()
  console.log(
    'Inline Places, gray last-known markers and zone drawing passed with simulated Maps. Route requests preserved stop order and omitted free text. No external traffic.',
  )
}
