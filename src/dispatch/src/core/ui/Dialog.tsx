import { useLayoutEffect, useRef, type MouseEvent, type ReactNode } from 'react'
import { keepOpen } from './guard.ts'
import './dialog.css'

type Props = {
  title: string
  label?: string
  className?: string
  side?: 'left' | 'right'
  close: () => void
  closeLabel?: string
  busy?: boolean
  children: ReactNode
}

// Footer buttons follow the same draft and pending-save checks as Escape.
export function cancelDialog(event: MouseEvent<HTMLButtonElement>) {
  event.currentTarget.closest('dialog')?.dispatchEvent(new Event('cancel', { cancelable: true }))
}

// Native dialogs keep focus in the topmost surface and restore it on close.
// Only drawers dismiss on a backdrop click. Both ends of a drag must be outside.
export function Dialog({
  title,
  label = title,
  className = '',
  side,
  close,
  closeLabel = 'Close',
  busy = false,
  children,
}: Props) {
  const ref = useRef<HTMLDialogElement>(null)
  const backdrop = useRef(false)
  useLayoutEffect(() => {
    const dialog = ref.current!
    dialog.showModal()
    return () => dialog.close()
  }, [])

  function outside(x: number) {
    const { left, right } = ref.current!.getBoundingClientRect()
    return x < left || x >= right
  }

  return (
    <dialog
      ref={ref}
      className={side ? ('ow-drawer ' + className).trim() : className}
      data-side={side}
      aria-label={label}
      onClose={keepOpen}
      onCancel={(event) => {
        if (event.target !== event.currentTarget) return
        event.preventDefault()
        event.stopPropagation()
        if (!busy) close()
      }}
      onPointerDown={(event) => {
        backdrop.current = !!side && event.target === event.currentTarget && outside(event.clientX)
      }}
      onClick={(event) => {
        if (backdrop.current && !busy && event.target === event.currentTarget && outside(event.clientX)) close()
        backdrop.current = false
      }}
    >
      <header className="ow-dialog-head">
        <h2>{title}</h2>
        <button type="button" aria-label={closeLabel} disabled={busy} onClick={close}>
          ×
        </button>
      </header>
      {children}
    </dialog>
  )
}
