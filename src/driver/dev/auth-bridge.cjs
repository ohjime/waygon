const http = require('node:http')

const allowed = new Set([
  'GET /api/auth/session', 'POST /api/auth/login', 'POST /api/auth/logout',
  'GET /api/examples/nearby', 'POST /api/examples/claim',
])

// Local synthetic data only. Never proxy arbitrary paths, hosts, headers or cookies.
function authBridge(next, port) {
  return (req, res, done) => {
    if (!req.url.startsWith('/api/')) return next(req, res, done)
    res.setHeader('Cache-Control', 'no-store')
    if (!allowed.has(req.method + ' ' + req.url)) return res.writeHead(404).end()
    if (req.headers.origin || req.headers['x-open-wagon'] !== 'expo-go') return res.writeHead(403).end()
    if (req.method === 'POST' && req.headers['content-type'] !== 'application/json') return res.writeHead(415).end()

    const headers = { 'Content-Type': 'application/json', 'X-Open-Wagon-Client': 'driver' }
    // Older installs can send a longer-path /api/auth cookie before the new /api cookie.
    const cookie = req.headers.cookie?.split(/;\s*/).findLast(value => /^dispatcher_session=[A-Za-z0-9]+$/.test(value))
    if (cookie) headers.Cookie = cookie
    const upstream = http.request({
      hostname: '127.0.0.1', port, path: req.url, method: req.method, headers, timeout: 8000,
    }, reply => {
      const session = reply.headers['set-cookie']?.find(value => value.startsWith('dispatcher_session='))
      // Keep this HttpOnly cookie off Metro asset and bundle requests.
      if (session) res.setHeader('Set-Cookie', session.replace('Path=/;', 'Path=/api;'))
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
