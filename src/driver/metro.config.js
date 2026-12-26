const { getDefaultConfig } = require('expo/metro-config')
const { authBridge } = require('./dev/auth-bridge.cjs')

const config = getDefaultConfig(__dirname)
// A development-only bridge. No second LAN listener and no public Go port.
if (process.env.WAYGON_LOCAL_PORT) {
  const enhance = config.server.enhanceMiddleware
  config.server.enhanceMiddleware = (middleware, server) => {
    const next = enhance ? enhance(middleware, server) : middleware
    return authBridge(next, Number(process.env.WAYGON_LOCAL_PORT))
  }
}

module.exports = config
