import { readdirSync, readFileSync } from 'node:fs'
import { dirname, normalize, relative, resolve, sep } from 'node:path'
import postcss from 'postcss'
import { parseSync, Visitor } from 'rolldown/utils'
import pkg from './package.json' with { type: 'json' }

// The grouping directory is never a single shared feature.
const folders = ['app', 'core', 'features']

function boundary(path) {
  const [top, feature] = path.split('/')
  if (top === 'features' && feature) return 'features/' + feature
  if (top === 'app' || top === 'core' || path === 'main.tsx') return top
}

function allowed(from, to) {
  if (!from || !to || to === 'main.tsx') return false
  if (from === 'main.tsx') return to === 'app'
  return from === 'app' || from === to || to === 'core'
}

export function lintSource(file, text) {
  const errors = []
  const from = boundary(file)
  function check(specifier, line) {
    const report = message => errors.push(`src/${file}:${line}  ${message}`)
    if (typeof specifier !== 'string') return report('Use a literal import path so its boundary can be checked.')
    if (!specifier.startsWith('.')) {
      const name = specifier.split('/').slice(0, specifier.startsWith('@') ? 2 : 1).join('/')
      if (Object.hasOwn(pkg.dependencies, name) && normalize(specifier) === specifier) return
      return report(`Use a relative path for local imports or a declared dependency. Found "${specifier}".`)
    }
    const target = resolve('src', dirname(file), specifier.split(/[?#]/)[0])
    const to = boundary(relative('src', target).split(sep).join('/'))
    if (!allowed(from, to)) report(`${from} cannot import ${to ?? 'outside app, core or a feature'} ("${specifier}"). Wire features together in app/.`)
  }

  if (file.endsWith('.css')) {
    postcss.parse(text, { from: file }).walkAtRules('import', rule => {
      const path = rule.params.match(/^(?:url\(\s*)?["']?([^"')\s]+)/)?.[1]
      check(path && !path.startsWith('/') ? './' + path : path, rule.source.start.line)
    })
  } else if (/\.[cm]?[jt]sx?$/.test(file)) {
    const parsed = parseSync(file, text)
    if (parsed.errors.length) return parsed.errors.map(error => `src/${file}  ${error.message}`)
    const line = node => text.slice(0, node.start).split('\n').length
    const source = node => check(node.source.value, line(node))
    new Visitor({
      ImportDeclaration: source,
      ImportExpression: source,
      TSImportType: source,
      TSExternalModuleReference: node => check(node.expression.value, line(node)),
      ExportAllDeclaration: source,
      ExportNamedDeclaration: node => { if (node.source) source(node) },
      CallExpression(node) {
        if (node.callee.name === 'require') check(node.arguments[0]?.value, line(node))
        if (node.callee.object?.type === 'MetaProperty' && node.callee.property.name === 'glob') {
          check(undefined, line(node))
        }
      },
    }).visit(parsed.program)
  }
  return errors
}

export function lintTree(root = 'src') {
  const errors = []
  const top = readdirSync(root, { withFileTypes: true })
  for (const folder of folders) {
    if (!top.some(item => item.name === folder && item.isDirectory())) errors.push(`Missing src/${folder}/`)
  }
  if (!top.some(item => item.name === 'main.tsx' && item.isFile())) errors.push('Missing src/main.tsx')
  for (const entry of readdirSync(root, { recursive: true, withFileTypes: true })) {
    const path = resolve(entry.parentPath, entry.name)
    const file = relative(root, path).split(sep).join('/')
    if (entry.isDirectory() && !file.includes('/') && !folders.includes(file)) {
      errors.push(`src/${file}/  Place each feature under src/features/.`)
    }
    if (entry.isSymbolicLink()) errors.push(`src/${file}  Source links can hide dependencies.`)
    if (!entry.isFile() || entry.name === '.DS_Store') continue
    if (!file.includes('/') && file !== 'main.tsx') errors.push(`src/${file}  Only main.tsx belongs directly in src/.`)
    if (dirname(file) === 'features') errors.push(`src/${file}  Put this file inside its feature folder.`)
    if (/\.(?:[cm]?[jt]sx?|css)$/.test(file)) errors.push(...lintSource(file, readFileSync(path, 'utf8')))
  }
  return errors
}

if (process.argv[1] === import.meta.filename) {
  const errors = lintTree()
  if (errors.length) {
    console.error(errors.join('\n'))
    process.exitCode = 1
  } else console.log('Dispatcher dependency boundaries passed.')
}
