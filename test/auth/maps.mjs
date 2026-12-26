import assert from 'node:assert/strict'

// The test fleet has no Maps key. Exercise the opt-in UI and the client
// adapter with a browser-local library. Do not contact Google or send PII.
function fakeMaps() {
  const calls = (window.calls = { libraries: [], routes: [], polylines: 0, pans: 0 })
  calls.lookups = []
  const AutocompleteSuggestion = {
    async fetchAutocompleteSuggestions({ input, includedRegionCodes }) {
      calls.lookups.push(input)
      calls.countries = includedRegionCodes
      if (input === 'Fail lookup') throw new Error('Unavailable')
      if (input === 'No matches') return { suggestions: [] }
      const addresses = {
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
  class LatLngBounds {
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
      return { fromLatLngToDivPixel: () => ({ x: 100, y: 100 }) }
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
          event: { clearInstanceListeners() {} },
        }
      },
    },
  }
}
export async function checkMaps(context, base) {
  assert.equal(base, 'http://127.0.0.1:18190')
  const page = await context.newPage()
  const external = []
  const errors = []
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
  const fleet = await context.newPage()
  await fleet.addInitScript(fakeMaps)
  await fleet.route('**/*', (r) => {
    const url = new URL(r.request().url())
    if (url.origin === base) return r.continue()
    external.push(url.origin)
    return r.abort()
  })
  await fleet.route(base + '/api/dispatch/maps', (r) =>
    r.fulfill({ json: { browserKey: 'fixture-local-only' } }),
  )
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
    ]
    await r.fulfill({ json: board })
  })
  await fleet.goto(base + '/#/map')
  const target = fleet.getByRole('region', { name: 'Driver locations' })
  const marker = target.getByRole('button', { name: 'Driver D1 · Car' })
  await marker.click()
  await fleet.getByRole('button', { name: 'View rides' }).waitFor()
  await fleet.getByRole('checkbox', { name: /Auto-refresh/ }).uncheck()
  assert.equal(await fleet.evaluate(() => window.calls.pans), 1)
  await fleet.getByRole('button', { name: 'Zoom to Fit' }).click()
  assert.equal(await fleet.evaluate(() => window.calls.maps), 1)
  await fleet.getByRole('button', { name: 'Use local map' }).click()
  await fleet.getByRole('button', { name: 'Reset map view' }).waitFor()
  await fleet.close()
  assert.deepEqual(external, [])
  assert.deepEqual(errors, [])
  await page.close()
  console.log(
    'Inline Places and fleet map passed. Route requests preserved stop order and omitted free text. No external traffic.',
  )
}
