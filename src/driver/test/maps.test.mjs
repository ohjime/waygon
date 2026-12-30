import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { chmodSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

test('only the Android native manifest receives the Maps SDK key', () => {
  const folder = mkdtempSync(join(tmpdir(), 'waygon-maps-test-'))
  const env = {
    PATH: process.env.PATH,
    HOME: process.env.HOME,
    EXPO_NO_DOTENV: '1',
    EXPO_NO_TELEMETRY: '1',
    EXPO_OFFLINE: '1',
  }
  function config(type) {
    return JSON.parse(
      execFileSync('node_modules/.bin/expo', ['config', '--type', type, '--json'], {
        env,
        encoding: 'utf8',
        maxBuffer: 4 * 1024 * 1024,
      }),
    )
  }
  try {
    assert.equal(config('public').extra?.waygonMaps, undefined)
    const marker = (platform) => 'synthetic_mobile_map_configuration_' + platform
    for (const platform of ['android', 'ios']) {
      const path = join(folder, platform)
      writeFileSync(path, marker(platform), { mode: 0o600 })
      env['WAYGON_MAPS_' + platform.toUpperCase()] = path
    }
    const manifest = config('public')
    assert.deepEqual(manifest.extra?.waygonMaps, { android: true })
    const builds = config('introspect')._internal.modResults
    const entries = builds.android.manifest.manifest.application[0]['meta-data']
    const keys = entries.filter((entry) => entry.$['android:name'] === 'com.google.android.geo.API_KEY')
    assert.deepEqual(keys.map((entry) => entry.$['android:value']), [marker('android')])
    for (const platform of ['android', 'ios']) {
      assert.equal(JSON.stringify(manifest).includes(marker(platform)), false)
      assert.equal(JSON.stringify(builds.ios).includes(marker(platform)), false)
    }
    assert.equal(JSON.stringify(builds.android).includes(marker('ios')), false)
    assert.equal(JSON.stringify(builds.android).includes('googleMapId'), false)
  } finally {
    rmSync(folder, { force: true, recursive: true })
  }
})

test('native Maps plugin rejects relative, shared, linked and malformed key files', async () => {
  const { default: plugin } = await import('../dev/native-maps.cjs')
  const folder = mkdtempSync(join(tmpdir(), 'waygon-maps-config-'))
  const original = process.env.WAYGON_MAPS_ANDROID
  try {
    const file = join(folder, 'input')
    const link = join(folder, 'link')
    writeFileSync(file, 'invalid', { mode: 0o600 })
    symlinkSync(file, link)
    for (const path of ['relative', link, file]) {
      process.env.WAYGON_MAPS_ANDROID = path
      assert.throws(() => plugin({}), /Android Maps SDK key file/)
    }
    chmodSync(file, 0o644)
    assert.throws(() => plugin({}), /mode 0600/)
  } finally {
    if (original === undefined) delete process.env.WAYGON_MAPS_ANDROID
    else process.env.WAYGON_MAPS_ANDROID = original
    rmSync(folder, { force: true, recursive: true })
  }
})
