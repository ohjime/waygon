const path = require('node:path')
const { getDefaultConfig } = require('expo/metro-config')
const { authBridge } = require('./dev/auth-bridge.cjs')

const config = getDefaultConfig(__dirname)
config.watchFolders.push(path.resolve(__dirname, '../shared'))

// Babel helpers referenced from the sibling TypeScript package resolve here.
config.resolver.nodeModulesPaths = [path.resolve(__dirname, 'node_modules')]

// A development-only bridge. No second LAN listener and no public Go port.
if (process.env.OPEN_WAGON_DEMO_PORT) {
  const enhance = config.server.enhanceMiddleware
  config.server.enhanceMiddleware = (middleware, server) => {
    const next = enhance ? enhance(middleware, server) : middleware
    return authBridge(next, Number(process.env.OPEN_WAGON_DEMO_PORT))
  }
}

module.exports = config
