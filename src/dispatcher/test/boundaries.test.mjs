import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import test from 'node:test'
import { lintSource, lintTree } from '../lint.mjs'

test('entry, app, core and future features can follow the rules without a feature list', () => {
  for (const [file, code] of [
    ['main.tsx', "import { App } from './app/App'"],
    ['app/App.tsx', "import '../core/theme.css'; import { Reports } from '../features/reports/Reports'"],
    ['core/ui.ts', "export * from './styles'"],
    ['features/reports/ui/Page.tsx', "import '../data'; import '../../../core/ui'; import { useState } from 'react'"],
    ['features/reports/page.css', "@import '../../core/theme.css';"],
  ]) assert.deepEqual(lintSource(file, code), [])
})

test('imports, re-exports, type references and lazy imports cannot cross boundaries', () => {
  for (const [file, code] of [
    ['main.tsx', "import './features/auth/login'"],
    ['app/App.tsx', "import '../main'"],
    ['app/App.tsx', "import '../features'"],
    ['app/App.tsx', "import '../auth/login'"],
    ['features/home/home.css', "@import '../auth/sign-in.css';"],
    ['core/shared.ts', "export * from '../features/auth/login'"],
    ['core/theme.css', "@import url('../features/home/home.css');"],
    ['features/home/Home.tsx', "import { authRepository } from '../auth/repository.ts'"],
    ['features/home/Home.tsx', "export { LoginForm } from '../auth/LoginForm'"],
    ['features/home/sub/data.ts', "import type { X } from '../../auth/repository'"],
    ['features/home/sub/data.ts', "type T = import('../../auth/repository').User"],
    ['features/home/view.ts', "import('../../app/App')"],
    ['features/home/view.ts', "import('../../core/../features/auth/login')"],
    ['features/home/view.ts', "import('/src/features/auth/login')"],
    ['features/home/view.ts', "import(variable)"],
    ['features/home/view.ts', "require('../auth/login')"],
    ['features/home/view.ts', "import.meta.glob('../auth/*.ts')"],
    ['features/home/view.ts', "import '../../../test/helpers'"],
  ]) assert.equal(lintSource(file, code).length, 1, file + ' ' + code)
})

test('only main.tsx is loose and each feature needs its own folder under features', t => {
  const root = mkdtempSync('layout-')
  t.after(() => rmSync(root, { recursive: true }))
  assert.equal(lintTree(root).length, 4)
  for (const name of ['core', 'app', 'features', 'features/home']) mkdirSync(root + '/' + name)
  writeFileSync(root + '/main.tsx', "import './app/App.tsx'")
  assert.deepEqual(lintTree(root), [])
  mkdirSync(root + '/home')
  writeFileSync(root + '/features/shared.ts', '')
  writeFileSync(root + '/theme.css', '')
  assert.equal(lintTree(root).length, 3)
})
