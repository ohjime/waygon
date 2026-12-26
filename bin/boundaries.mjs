import { readdirSync, readFileSync } from 'node:fs'
import { dirname, posix, relative, resolve, sep } from 'node:path'

// The grouping directory is never a single shared feature.
const folders = ['app', 'core', 'features', 'examples']

// Apply the same direction to type and value imports.
const layers = {
  models: ['models'],
  repositories: ['models', 'repositories', 'providers'],
  providers: ['models', 'providers', 'clients', 'generated'],
  clients: ['models', 'clients', 'generated'],
}

function layer(path) {
  const [top, folder] = path.split('/')
  if (top === 'core') return folder
}

function networkCall(callee) {
  let name
  if (callee.type === 'Identifier') name = callee.name
  if (['globalThis', 'window', 'self', 'global'].includes(callee.object?.name)) {
    name = callee.computed ? callee.property.value : callee.property.name
  }
  return ['fetch', 'XMLHttpRequest', 'WebSocket', 'EventSource'].includes(name)
}

function boundary(path) {
  const [top, feature] = path.split('/')
  if (top === 'features' && feature && feature !== 'examples') return 'features/' + feature
  if (top === 'app' || top === 'core' || top === 'examples' || path === 'main.tsx') return top
}

function allowed(from, to) {
  if (!from || !to || to === 'main.tsx') return false
  if (from === 'main.tsx') return to === 'app'
  return from === 'app' || from === to || to === 'core'
}

// Each application resolves its own parser dependencies and package manifest.
export function createBoundaryChecks(appDir, { parseSync, Visitor, postcss }) {
  const manifest = JSON.parse(readFileSync(resolve(appDir, 'package.json'), 'utf8'))
  function lintSource(file, text) {
    const errors = []
    const from = boundary(file)
    const sourceLayer = layer(file)
    const restrictNetwork = Object.hasOwn(layers, sourceLayer) && sourceLayer !== 'clients'
    const base = resolve(appDir, 'src')
    const label = 'src'
    const report = (line, message) => errors.push(`${label}/${file}:${line}  ${message}`)
    function check(specifier, line) {
      if (typeof specifier !== 'string') return report(line, 'Use a literal import path so its boundary can be checked.')
      let target
      if (specifier.startsWith('.')) {
        const resolved = resolve(base, dirname(file), specifier.split(/[?#]/)[0])
        target = relative(base, resolved).split(sep).join('/')
      } else {
        const name = specifier.split('/').slice(0, specifier.startsWith('@') ? 2 : 1).join('/')
        if (!Object.hasOwn(manifest.dependencies, name) || manifest.dependencies[name].startsWith('file:') || posix.normalize(specifier) !== specifier) {
          return report(line, `Use a relative path for local imports or a declared dependency. Found "${specifier}".`)
        }
        if (restrictNetwork) report(line, `Core ${sourceLayer} cannot import external package "${name}".`)
        return
      }
      const to = boundary(target)
      if (!allowed(from, to)) {
        return report(line, `${from} cannot import ${to ?? 'outside app, core or a feature'} ("${specifier}"). Wire features together in app/.`)
      }
      if (Object.hasOwn(layers, sourceLayer) && !layers[sourceLayer].includes(layer(target))) {
        report(line, `Core ${sourceLayer} cannot import "${specifier}". Allowed layers: ${layers[sourceLayer].join(', ')}.`)
      }
    }

    if (file.endsWith('.css')) {
      postcss.parse(text, { from: file }).walkAtRules('import', rule => {
        const path = rule.params.match(/^(?:url\(\s*)?["']?([^"')\s]+)/)?.[1]
        check(path && !path.startsWith('/') ? './' + path : path, rule.source.start.line)
      })
    } else if (/\.[cm]?[jt]sx?$/.test(file)) {
      const parsed = parseSync(file, text)
      if (parsed.errors.length) return parsed.errors.map(error => `${label}/${file}  ${error.message}`)
      const line = node => text.slice(0, node.start).split('\n').length
      const source = node => check(node.source.value, line(node))
      const checkNetwork = node => {
        if (sourceLayer !== 'clients' && networkCall(node.callee)) {
          report(line(node), `Keep direct network calls in core/clients, outside ${file}.`)
        }
      }
      new Visitor({
        ImportDeclaration: source,
        ImportExpression: source,
        TSImportType: source,
        TSExternalModuleReference: node => check(node.expression.value, line(node)),
        ExportAllDeclaration: source,
        ExportNamedDeclaration: node => { if (node.source) source(node) },
        NewExpression: checkNetwork,
        CallExpression(node) {
          checkNetwork(node)
          if (node.callee.name === 'require') check(node.arguments[0]?.value, line(node))
          if (node.callee.object?.type === 'MetaProperty' && node.callee.property.name === 'glob') {
            check(undefined, line(node))
          }
        },
      }).visit(parsed.program)
    }
    return errors
  }

  function lintTree(root = resolve(appDir, 'src')) {
    const errors = []
    const top = readdirSync(root, { withFileTypes: true })
    for (const folder of folders) {
      if (!top.some(item => item.name === folder && item.isDirectory())) errors.push(`Missing ${root}/${folder}/`)
    }
    if (!top.some(item => item.name === 'main.tsx' && item.isFile())) errors.push('Missing src/main.tsx')
    for (const entry of readdirSync(root, { recursive: true, withFileTypes: true })) {
      const path = resolve(entry.parentPath, entry.name)
      const file = relative(root, path).split(sep).join('/')
      if (entry.isDirectory() && !file.includes('/') && !folders.includes(file)) {
        errors.push(`${root}/${file}/  Place each feature under ${root}/features/.`)
      }
      if (file === 'features/examples') errors.push(`${root}/${file}/  Examples belong alongside features/.`)
      if (entry.isSymbolicLink()) errors.push(`${root}/${file}  Source links can hide dependencies.`)
      if (!entry.isFile() || entry.name === '.DS_Store') continue
      if (!file.includes('/') && file !== 'main.tsx') errors.push(`src/${file}  Only main.tsx belongs directly in src/.`)
      if (dirname(file) === 'features') errors.push(`${root}/${file}  Put this file inside its feature folder.`)
      if (/\.(?:[cm]?[jt]sx?|css)$/.test(file)) errors.push(...lintSource(file, readFileSync(path, 'utf8')))
    }
    return errors
  }

  function run() {
    const errors = lintTree()
    if (errors.length) {
      console.error(errors.join('\n'))
      process.exitCode = 1
    } else console.log(manifest.name + ' dependency boundaries passed.')
  }

  return { lintSource, lintTree, run }
}
