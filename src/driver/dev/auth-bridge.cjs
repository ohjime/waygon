const http = require('node:http')

const allowed = new Set([
  'GET /api/auth/session', 'POST /api/auth/device', 'POST /api/auth/device/poll', 'POST /api/auth/logout',
  'GET /api/examples/nearby', 'POST /api/examples/claim',
])

// Only local Expo Go requests reach this adapter. Production connects to the API directly.
function authBridge(next, port) {
  return (req, res, done) => {
    if (!req.url.startsWith('/api/')) return next(req, res, done)
    res.setHeader('Cache-Control', 'no-store')
    if (!allowed.has(req.method + ' ' + req.url)) return res.writeHead(404).end()
    if (req.headers.origin || req.headers['x-waygon'] !== 'expo-go') return res.writeHead(403).end()
    if (req.method === 'POST' && req.headers['content-type'] !== 'application/json') return res.writeHead(415).end()

    const headers = { 'Content-Type': 'application/json' }
    const cookies = req.headers.cookie?.split(/;\s*/).filter(value => /^waygon_(session|device)=[\w-]+$/.test(value))
    if (cookies?.length) headers.Cookie = cookies.join('; ')
    const upstream = http.request({
      hostname: '127.0.0.1', port, path: req.url, method: req.method, headers, timeout: 9000,
    }, reply => {
      // Keep the device challenge and session away from Metro assets.
      const scoped = reply.headers['set-cookie']
        ?.filter(value => /^waygon_(session|device)=/.test(value))
        .map(value => value.replace('Path=/;', 'Path=/api;'))
      if (scoped?.length) res.setHeader('Set-Cookie', scoped)
      if (reply.headers['content-type']) res.setHeader('Content-Type', reply.headers['content-type'])
      res.writeHead(reply.statusCode)
      reply.on('error', () => res.destroy())
      reply.pipe(res)
    })
    upstream.on('timeout', () => upstream.destroy())
    upstream.on('error', () => {
      if (res.headersSent) res.destroy()
      else res.writeHead(503).end()
    })
    req.on('aborted', () => upstream.destroy())
    req.pipe(upstream)
  }
}
module.exports = { authBridge }
