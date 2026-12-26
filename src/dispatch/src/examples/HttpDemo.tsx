import { useState } from 'react'
import { useRepositories } from '../core/context.ts'
import type { GreetingRequest } from '../core/models/examples.ts'

type Method = GreetingRequest['method']
const hints: Record<Method, string> = {
  GET: 'Read the current greeting. It starts as “Hello, World!”',
  POST: 'Preview a greeting without saving it.',
  PUT: 'Replace both fields. Try GET next to see the change.',
  PATCH: 'Change the name and keep the greeting word.',
  DELETE: 'Reset the greeting to “Hello, World!”',
  HEAD: 'Read the response headers without the JSON body.',
  OPTIONS: 'Ask the server which methods it accepts.',
}

export function HttpDemo() {
  const { examples } = useRepositories()
  const [method, setMethod] = useState<Method>('GET')
  const [word, setWord] = useState('Hi')
  const [name, setName] = useState('Alex')
  const [pending, setPending] = useState(false)
  const [result, setResult] = useState('')
  const request: GreetingRequest = method === 'PUT' ? { method, body: { word, name } }
    : method === 'POST' || method === 'PATCH' ? { method, body: { name } } : { method }

  async function send() {
    setPending(true)
    setResult('')
    try {
      const { status, body, type, allow } = await examples.request(request)
      setResult(['HTTP ' + status, type && 'Content-Type: ' + type, allow && 'Allow: ' + allow, body].filter(Boolean).join('\n'))
    } catch (error) {
      setResult(error instanceof Error ? error.message : 'Request failed')
    } finally {
      setPending(false)
    }
  }

  return (
    <form onSubmit={event => { event.preventDefault(); void send() }}>
      <div className="choices methods">
        {(Object.keys(hints) as Method[]).map(verb => (
          <button type="button" key={verb} aria-pressed={verb === method} disabled={pending}
            onClick={() => { setMethod(verb); setResult('') }}>{verb}</button>
        ))}
      </div>
      <p>{hints[method]}</p>
      <div className="exchange">
        <div>
          <h2>Request</h2>
          <pre>{method} {examples.greetingPath}{'body' in request && '\n' + JSON.stringify(request.body, null, 2)}</pre>
        </div>
        <div>
          <h2>Response</h2>
          <pre role="status">{pending ? 'Waiting…' : result || 'Send a request to see the reply.'}</pre>
        </div>
      </div>
      <div className="controls">
        {method === 'PUT' && <label>Word<input required maxLength={40} disabled={pending} value={word} onChange={e => setWord(e.target.value)} /></label>}
        {'body' in request && <label>Name<input required maxLength={40} disabled={pending} value={name} onChange={e => setName(e.target.value)} /></label>}
        <button disabled={pending}>Send request</button>
      </div>
      <small>One shared greeting in Go memory. Restarting the server resets it.</small>
    </form>
  )
}
