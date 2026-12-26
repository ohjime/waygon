import { useState } from 'react'
import { ClaimDemo, NearbyDemo } from './DatabaseDemo.tsx'
import { HttpDemo } from './HttpDemo.tsx'
import { SocketDemo } from './SocketDemo.tsx'
import './playground.css'

const demos = {
  HTTP: HttpDemo,
  WebSocket: SocketDemo,
  'Nearby drivers': NearbyDemo,
  'Claim a ride': ClaimDemo,
}

export function Playground() {
  const [open, setOpen] = useState(false)
  const [selected, setSelected] = useState<keyof typeof demos>('HTTP')
  const Demo = demos[selected]
  return (
    <details className="playground" onToggle={event => setOpen(event.currentTarget.open)}>
      <summary>API playground</summary>
      {open && (
        <section aria-label="API examples">
          <div className="choices">
            {(Object.keys(demos) as (keyof typeof demos)[]).map(name => (
              <button key={name} aria-pressed={selected === name} onClick={() => setSelected(name)}>{name}</button>
            ))}
          </div>
          <Demo />
        </section>
      )}
    </details>
  )
}
