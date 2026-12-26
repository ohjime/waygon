import assert from 'node:assert/strict'
import test from 'node:test'
import { lintSource } from '../boundaries.mjs'

test('the Expo entry imports packages and App, features use local modules', () => {
  for (const [file, source] of [
    ['main.tsx', "import { registerRootComponent } from 'expo'; import { App } from './app/App'"],
    ['app/App.tsx', "import '../features/home/Home'; import '../core/providers/auth'"],
    ['app/App.tsx', "import '../examples/Examples'"],
    ['examples/Examples.tsx', "import '../core/theme'; import '../core/repositories/examples'"],
    ['features/auth/SignIn.tsx', "import { Text } from 'react-native'; import './LoginArtwork'"],
    ['features/auth/form/Field.tsx', "import '../../../core/theme'; import '../SignIn'"],
  ]) assert.deepEqual(lintSource(file, source), [])
})

test('the native app cannot reach into the web app or bypass feature boundaries', () => {
  for (const [file, source] of [
    ['main.tsx', "import './core/clients/http'"],
    ['features/home/nav/Button.tsx', "import '../../auth/SignIn'"],
    ['features/home/Home.tsx', "import '../../app/App'"],
    ['features/home/Home.tsx', "import '../../examples/Examples'"],
    ['examples/Examples.tsx', "import '../features/auth/SignIn'"],
    ['core/context.ts', "import '../examples/Examples'"],
    ['features/home/Home.tsx', "import '../../../../dispatch/src/features/home/Home'"],
    ['features/home/Home.tsx', "import 'react-dom/client'"],
  ]) assert.equal(lintSource(file, source).length, 1, source)
})

test('native Core observes the same layer rules for type imports, calls and constructors', () => {
  for (const [file, source] of [
    ['core/clients/http.ts', "fetch(url)"],
    ['core/models/auth.ts', "import type { User } from './identity'"],
    ['core/providers/auth.ts', "import type { HttpClient } from '../clients/http'"],
    ['core/repositories/auth.ts', "import type { Identity } from '../providers/auth'"],
  ]) assert.deepEqual(lintSource(file, source), [])

  for (const [file, source] of [
    ['core/models/account.ts', "import type { View } from 'react-native'"],
    ['core/models/account.ts', "import type { Identity } from '../providers/auth'"],
    ['core/providers/auth.ts', "import '../repositories/auth'"],
    ['core/repositories/examples.ts', "import '../clients/http'"],
    ['core/repositories/auth.ts', "import '../generated/auth'"],
    ['core/repositories/auth.ts', 'new WebSocket(url)'],
    ['core/repositories/auth.ts', 'globalThis.fetch(url)'],
    ['core/repositories/auth.ts', 'new XMLHttpRequest()'],
    ['features/rides/Rides.tsx', 'new EventSource(url)'],
    ['features/rides/Rides.tsx', 'fetch(url)'],
    ['app/session.ts', 'window.fetch(url)'],
    ['core/clients/http.ts', "import '../providers/auth'"],
  ]) assert.equal(lintSource(file, source).length, 1, file + ' ' + source)
})
