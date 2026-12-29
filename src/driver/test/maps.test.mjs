import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

test('Maps SDK inputs stay on their own native platform and out of the public Expo manifest', () => {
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
    assert.deepEqual(manifest.extra.waygonMaps, { android: true, ios: true })
    const builds = config('introspect')._internal.modResults
    for (const platform of ['android', 'ios']) {
      const other = platform === 'android' ? 'ios' : 'android'
      assert.equal(JSON.stringify(manifest).includes(marker(platform)), false)
      assert.equal(JSON.stringify(builds[platform]).includes(marker(platform)), true)
      assert.equal(JSON.stringify(builds[other]).includes(marker(platform)), false)
    }
  } finally {
    rmSync(folder, { force: true, recursive: true })
  }
})
