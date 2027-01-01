import assert from 'node:assert/strict'
import test from 'node:test'
import { createMapViews } from '../src/core/clients/googleRoadmap.ts'

function openMap(mount: ReturnType<typeof createMapViews>, view: Parameters<typeof mount>[0] = 'trip') {
  const target = {
    ownerDocument: { createElement: () => ({ style: {}, remove() {} }) },
    replaceChildren() {},
  } as unknown as HTMLElement
  const maps = {
    Map: class {
      constructor(_canvas: HTMLElement, options: google.maps.MapOptions) {
        this.setOptions(options)
      }
      setOptions(options: google.maps.MapOptions) {
        assert.equal(options.streetViewControl, false)
        assert.equal(options.streetView, undefined)
      }
      moveCamera() {}
    },
  } as unknown as google.maps.MapsLibrary
  return mount(view, target, maps, {})
}

test('all Dispatch map layouts disable Street View on creation and reuse', () => {
  const mount = createMapViews()
  for (const view of ['trip', 'fleet', 'driver', 'zone'] as const) {
    const first = openMap(mount, view)
    first.release(true)
    assert.equal(openMap(mount, view).map, first.map)
  }
})

test('parallel maps stay independent and idle maps never cross signed-in clients', () => {
  const mount = createMapViews()
  const first = openMap(mount)
  const second = openMap(mount)
  assert.notEqual(second.map, first.map)
  first.release(true)
  const third = openMap(mount)
  assert.equal(third.map, first.map)
  third.release(true)
  assert.notEqual(openMap(createMapViews()).map, first.map)
  second.release(false)
  assert.equal(openMap(mount).map, first.map)
})

test('a tab left open across midnight Pacific gets a new map on the next visit', (t) => {
  let now = 0
  t.mock.method(Date, 'now', () => now)
  for (const reset of ['2026-12-29T08:00:00Z', '2027-07-01T07:00:00Z']) {
    const mount = createMapViews()
    now = Date.parse(reset) - 1
    const first = openMap(mount)
    first.release(true)
    const before = openMap(mount)
    assert.equal(before.map, first.map)
    now++
    before.release(true)
    assert.notEqual(openMap(mount).map, first.map)
  }
})
