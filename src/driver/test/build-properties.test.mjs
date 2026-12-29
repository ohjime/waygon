import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import test from 'node:test'

test('Android startup rules and iOS static frameworks share one Expo build plugin', () => {
  for (const android of [false, true]) {
    for (const ios of [false, true]) {
      const plugins = JSON.parse(
        execFileSync(process.execPath, ['-p', 'JSON.stringify(require("./app.config.js")({config: {}}).plugins)'], {
          encoding: 'utf8',
          env: {
            ...(android && { WAYGON_FIREBASE_ANDROID: 'sample.json' }),
            ...(ios && { WAYGON_FIREBASE_IOS: 'sample.plist' }),
          },
        }),
      )
      const properties = plugins.filter((plugin) => plugin[0] === 'expo-build-properties')
      assert.equal(properties.length, 1)
      const [, options] = properties[0]
      assert.match(options.android.extraProguardRules, /WorkDatabase_Impl\s*\{\s*public <init>\(\);/)
      assert.equal(options.ios?.useFrameworks, ios ? 'static' : undefined)
    }
  }
})
