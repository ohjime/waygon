import type { ReactNode } from 'react'
import { Editor } from './Forms.tsx'
import { useDesk, useWrite } from './desk.tsx'

export function State({ value }: { value: string }) {
  const color = ['online', 'active', 'settled', 'available', 'paid', 'enabled', 'won', 'resolved'].includes(
    value,
  )
    ? 'good'
    : ['pending', 'flagged', 'busy', 'open', 'unsettled', 'disputed', 'scheduled', 'awaiting sign-in'].includes(
          value,
        )
      ? 'warn'
      : ['suspended', 'disabled', 'lost', 'overdue', 'rejected'].includes(value)
        ? 'bad'
        : ''
  return (
    <span className="desk-state" data-state={color}>
      {value}
    </span>
  )
}

export function LoadError({ error, retry }: { error?: string; retry?: () => void }) {
  const { reload } = useDesk()
  return error ? (
    <div role="alert">
      {error}{' '}
      <button type="button" className="desk-link" onClick={retry ?? reload}>
        Retry
      </button>
    </div>
  ) : null
}
export function Confirm({
  title,
  action,
  children,
  save,
  notice,
  close,
  done = close,
  danger = true,
  disabled = false,
  blocked,
}: {
  title: string
  action: string
  children: ReactNode
  save: (key: string) => Promise<unknown>
  notice: string
  close: () => void
  done?: () => void
  danger?: boolean
  disabled?: boolean
  blocked?: string
}) {
  const command = useWrite()
  return (
    <Editor
      task={command}
      close={close}
      title={title}
      action={action}
      danger={danger}
      disabled={disabled}
      blocked={blocked}
      submit={() => void command.save(save, notice, done)}
    >
      {children}
    </Editor>
  )
}
