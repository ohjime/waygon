import { useState, type FormEvent, type ReactNode } from 'react'
import { Tabs } from '../../core/ui/Forms.tsx'
import { State } from '../../core/ui/Status.tsx'
import './directory.css'

export function Identity({ name, status }: { name: string; status: string }) {
  return (
    <aside className="directory-identity">
      <span aria-hidden="true">
        {name
          .trim()
          .split(/\s+/)
          .slice(0, 2)
          .map((word) => word[0])
          .join('')}
      </span>
      <strong>{name}</strong>
      <State value={status} />
    </aside>
  )
}

type ProfileTab = { name: string; content: ReactNode; lazy?: boolean }
export function RecordProfile({ tabs }: { tabs: ProfileTab[] }) {
  const [active, select] = useState(tabs[0].name)
  // Retain any unsaved input on tab switches. Reveal the first invalid field before focusing it.
  function revealInvalid(event: FormEvent<HTMLDivElement>) {
    const input = event.target
    if (!(input instanceof HTMLInputElement)) return
    const tab = input.closest<HTMLElement>('[data-profile-tab][hidden]')?.dataset.profileTab
    if (!tab) return
    event.preventDefault()
    if (input !== event.currentTarget.querySelector('input:invalid')) return
    select(tab)
    requestAnimationFrame(() => input.reportValidity())
  }
  return (
    <div className="directory-tabs" onInvalidCapture={revealInvalid}>
      <Tabs choices={tabs.map(({ name }) => [name, name] as const)} value={active} change={select} />
      {tabs.map(({ name, content, lazy }) => (
        <div key={name} data-profile-tab={name} hidden={name !== active}>
          {(!lazy || name === active) && content}
        </div>
      ))}
    </div>
  )
}
