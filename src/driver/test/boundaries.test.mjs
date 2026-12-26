import assert from 'node:assert/strict'
import test from 'node:test'
import { lintSource } from '../boundaries.mjs'

test('the Expo entry imports packages and App, Auth can use shared login logic', () => {
  for (const [file, source] of [
    ['main.tsx', "import { registerRootComponent } from 'expo'; import { App } from './app/App'"],
    ['app/App.tsx', "import '../features/home/Home'; import '@open-wagon/shared/core/auth'"],
    ['app/App.tsx', "import '../examples/Examples'"],
    ['examples/Examples.tsx', "import '../core/theme'; import '../core/repositories/examples'"],
    ['features/auth/SignIn.tsx', "import { TextInput } from 'react-native'; import '@open-wagon/shared/features/auth/login'"],
    ['features/auth/form/Field.tsx', "import '../../../core/theme'; import '../SignIn'"],
  ]) assert.deepEqual(lintSource(file, source), [])
})

test('the native app cannot reach into the web app or bypass feature boundaries', () => {
  for (const [file, source] of [
    ['main.tsx', "import './core/clients/http'"],
    ['main.tsx', "import '@open-wagon/shared/core/auth'"],
    ['core/context.ts', "import '@open-wagon/shared/features/auth/login'"],
    ['features/home/Home.tsx', "import '@open-wagon/shared/features/auth/login'"],
    ['features/home/nav/Button.tsx', "import '../../auth/SignIn'"],
    ['features/home/Home.tsx', "import '../../app/App'"],
    ['features/home/Home.tsx', "import '../../examples/Examples'"],
    ['examples/Examples.tsx', "import '../features/auth/SignIn'"],
    ['core/context.ts', "import '../examples/Examples'"],
    ['features/home/Home.tsx', "import '../../../../dispatcher/src/features/home/Home'"],
    ['features/home/Home.tsx', "import 'react-dom/client'"],
  ]) assert.equal(lintSource(file, source).length, 1, source)
})

test('native Core observes the same layer rules for type imports, calls and constructors', () => {
  for (const [file, source] of [
    ['core/clients/http.ts', "import type { HttpClient } from '@open-wagon/shared/core/clients/http'; fetch(url)"],
    ['core/models/auth.ts', "import type { User } from '@open-wagon/shared/core/models/auth'"],
    ['core/providers/auth.ts', "import type { HttpClient } from '../clients/http'"],
    ['core/repositories/auth.ts', "import type { Identity } from '../providers/auth'"],
  ]) assert.deepEqual(lintSource(file, source), [])

  for (const [file, source] of [
    ['core/models/account.ts', "import type { View } from 'react-native'"],
    ['core/models/account.ts', "import type { Identity } from '../providers/auth'"],
    ['core/providers/auth.ts', "import '../repositories/auth'"],
    ['core/repositories/examples.ts', "import '../clients/http'"],
    ['core/repositories/auth.ts', "import type { HttpClient } from '@open-wagon/shared/core/clients/http'"],
    ['core/repositories/auth.ts', "import type { User } from '@open-wagon/shared/core/auth'"],
    ['core/repositories/auth.ts', "import '../generated/auth'"],
    ['core/repositories/auth.ts', 'new WebSocket(url)'],
    ['core/repositories/auth.ts', 'globalThis.fetch(url)'],
    ['core/repositories/auth.ts', 'new XMLHttpRequest()'],
    ['core/clients/http.ts', "import '../providers/auth'"],
  ]) assert.equal(lintSource(file, source).length, 1, file + ' ' + source)
})
