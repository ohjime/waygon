import { useEffect, useRef, useState } from 'react'
import { useRepositories } from '../core/context.ts'

export function SocketDemo() {
  const { examples } = useRepositories()
  const socket = useRef<ReturnType<typeof examples.connect> | null>(null)
  const [state, setState] = useState<'closed' | 'connecting' | 'open'>('closed')
  const [message, setMessage] = useState('Hello, World!')
  const [events, setEvents] = useState<string[]>([])

  useEffect(() => () => {
    socket.current?.close()
    socket.current = null
  }, [])

  function log(line: string) {
    setEvents(lines => [...lines.slice(-7), line])
  }

  function connect() {
    setState('connecting')
    setEvents(['GET ' + examples.socketPath, 'Upgrade: websocket'])
    socket.current = examples.connect({
      opened() {
        setState('open')
        log('101 Switching Protocols')
      },
      received(text) { log('Received  ←  ' + text) },
      closed(code) {
        socket.current = null
        setState('closed')
        log('Closed (' + code + ')')
      },
    })
  }

  function send() {
    if (socket.current?.send(message)) log('Sent      →  ' + message)
  }

  return (
    <form onSubmit={event => { event.preventDefault(); send() }}>
      <p>Connect once, then send several messages. Go echoes each one over the same socket.</p>
      <div className="exchange">
        <div>
          <h2>Connection · {state}</h2>
          {state === 'closed' ? <button type="button" onClick={connect}>Connect</button> :
            <button type="button" onClick={() => socket.current?.close()}>Disconnect</button>}
        </div>
        <div>
          <h2>Activity</h2>
          <pre role="log">{events.join('\n') || 'Connect to see the HTTP upgrade.'}</pre>
        </div>
      </div>
      <div className="controls">
        <label>Message<input required maxLength={120} value={message} onChange={e => setMessage(e.target.value)} /></label>
        <button disabled={state !== 'open'}>Send message</button>
      </div>
      <small>The server closes the connection after two minutes without a message.</small>
    </form>
  )
}
