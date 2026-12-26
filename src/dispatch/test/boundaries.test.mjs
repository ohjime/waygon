import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import test from 'node:test'
import { lintSource, lintTree } from '../lint.mjs'

test('entry, app, core and future features can follow the rules without a feature list', () => {
  for (const [file, code] of [
    ['main.tsx', "import { App } from './app/App'"],
    ['app/App.tsx', "import '../core/theme.css'; import { Reports } from '../features/reports/Reports'"],
    ['examples/Playground.tsx', "import { useRepositories } from '../core/context.ts'"],
    ['app/App.tsx', "import '../examples/Playground.tsx'"],
    ['features/auth/SignIn.tsx', "import { LoginArtwork } from './LoginArtwork'"],
    ['core/clients/http.ts', "import type { Session } from '../models/auth'"],
    ['core/repositories/examples.ts', "import type { createExampleProvider } from '../providers/examples.ts'"],
    ['core/ui.ts', "export * from './styles'"],
    [
      'features/reports/ui/Page.tsx',
      "import '../data'; import '../../../core/ui'; import { useState } from 'react'",
    ],
    ['features/reports/page.css', "@import '../../core/theme.css';"],
  ])
    assert.deepEqual(lintSource(file, code), [])
})

test('imports, re-exports, type references and lazy imports cannot cross boundaries', () => {
  for (const [file, code] of [
    ['main.tsx', "import './features/auth/login'"],
    ['examples/Playground.tsx', "import '../features/auth/login'"],
    ['features/home/Home.tsx', "import '../../examples/Playground'"],
    ['core/ui.ts', "import '../examples/Playground'"],
    ['app/App.tsx', "import '../../../driver/src/app/App'"],
    ['app/App.tsx', "import '@waygon/driver'"],
    ['app/App.tsx', "import '../main'"],
    ['app/App.tsx', "import '../features'"],
    ['app/App.tsx', "import '../auth/login'"],
    ['features/home/home.css', "@import '../auth/sign-in.css';"],
    ['core/shared.ts', "export * from '../features/auth/login'"],
    ['core/theme.css', "@import url('../features/home/home.css');"],
    ['features/home/Home.tsx', "import { Playground } from '../examples/Playground.tsx'"],
    ['features/home/Home.tsx', "export { LoginForm } from '../auth/LoginForm'"],
    ['features/home/sub/data.ts', "import type { X } from '../../auth/login'"],
    ['features/home/sub/data.ts', "type T = import('../../auth/login').User"],
    ['features/home/view.ts', "import('../../app/App')"],
    ['features/home/view.ts', "import('../../core/../features/auth/login')"],
    ['features/home/view.ts', "import('/src/features/auth/login')"],
    ['features/home/view.ts', 'import(variable)'],
    ['features/home/view.ts', "require('../auth/login')"],
    ['features/home/view.ts', "import.meta.glob('../auth/*.ts')"],
    ['features/home/view.ts', "import '../../../test/helpers'"],
  ])
    assert.equal(lintSource(file, code).length, 1, file + ' ' + code)
})

test('core layer rules include type-only imports', () => {
  for (const [file, source] of [
    ['core/models/auth.ts', "import type { Role } from './permissions'"],
    ['core/repositories/auth.ts', "import '../models/auth'; import './profile'; import '../providers/auth'"],
    ['core/providers/auth.ts', "import '../models/auth'; import '../generated/auth'; import '../clients/http'"],
    ['core/clients/http.ts', "import '../generated/auth'; import '../models/auth'; fetch(url)"],
  ])
    assert.deepEqual(lintSource(file, source), [])
  for (const [file, source] of [
    ['core/models/auth.ts', "import type { AuthProvider } from '../providers/auth'"],
    ['core/models/auth.ts', "import type { User } from 'react'"],
    ['core/models/auth.ts', "export type { Session } from '../repositories/auth'"],
    ['core/repositories/auth.ts', "import type { paths } from '../generated/auth'"],
    ['core/repositories/auth.ts', "import '../models/../clients/http'"],
    ['core/repositories/auth.ts', "import 'openapi-fetch'"],
    ['core/repositories/auth.ts', 'new globalThis.WebSocket(url)'],
    ['core/repositories/auth.ts', 'fetch(url)'],
    ['core/repositories/auth.ts', 'new XMLHttpRequest()'],
    ['features/rides/Rides.tsx', 'new EventSource(url)'],
    ['features/rides/Rides.tsx', 'fetch(url)'],
    ['app/session.ts', 'window.fetch(url)'],
    ['core/clients/http.ts', "import '../repositories/auth'"],
    ['core/providers/auth.ts', "import '../repositories/auth'"],
    ['core/providers/auth.ts', "window['fetch'](url)"],
  ])
    assert.equal(lintSource(file, source).length, 1, file + ' ' + source)
  assert.deepEqual(lintSource('core/clients/http.ts', "import createClient from 'openapi-fetch'"), [])
})

test('only main.tsx is loose and each feature needs its own folder under features', (t) => {
  const root = mkdtempSync('layout-')
  t.after(() => rmSync(root, { recursive: true }))
  assert.equal(lintTree(root).length, 5)
  for (const name of ['core', 'app', 'features', 'features/home', 'examples']) mkdirSync(root + '/' + name)
  writeFileSync(root + '/main.tsx', "import './app/App.tsx'")
  assert.deepEqual(lintTree(root), [])
  mkdirSync(root + '/home')
  writeFileSync(root + '/features/shared.ts', '')
  writeFileSync(root + '/theme.css', '')
  assert.equal(lintTree(root).length, 3)
})
