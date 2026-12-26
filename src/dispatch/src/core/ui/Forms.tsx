import {keepOpen,useDraftGuard} from './guard.ts'
import { useLayoutEffect, useRef, useState, type ComponentProps, type ReactNode } from 'react'
import { Problem, type Task } from './desk.tsx'

type FieldProps = { label: string; children: ReactNode; wide?: boolean; hint?: string }
export function Field({ label, children, wide, hint }: FieldProps) {
  return (
    <label className={'desk-field' + (wide ? ' wide' : '')}>
      <span>{label}</span>
      {children}
      {hint && <small>{hint}</small>}
    </label>
  )
}
type InputProps = Omit<ComponentProps<'input'>, 'onChange' | 'value'> & {
  label: string
  value?: string
  set: (text: string) => void
  wide?: boolean
  hint?: string
}
export function Input({ label, value, set, wide, hint, ...props }: InputProps) {
  return (
    <Field label={label} wide={wide} hint={hint}>
      <input {...props} value={value ?? ''} onChange={(e) => set(e.target.value)} />
    </Field>
  )
}
export function Note({
  label,
  value,
  set,
  maxLength = 1000,
}: {
  label: string
  value?: string
  set: (text: string) => void
  maxLength?: number
}) {
  return (
    <Field wide label={label}>
      <textarea value={value ?? ''} rows={3} maxLength={maxLength} onChange={(e) => set(e.target.value)} />
    </Field>
  )
}
type NumericProps = {
  label: string
  value?: number
  set: (value: number) => void
  min?: number
  max?: number
  scale?: number
  hint?: string
  clear?: () => void
  required?: boolean
}
export function Numeric(props:NumericProps) {
 return <BoundedNumber key={[props.min,props.max,props.scale].join(':')} {...props}/>
}
function BoundedNumber({
  label,
  value,
  set,
  min = 0,
  max = 9999999,
  scale = 1,
  hint,
  clear,
  required = true,
}: NumericProps) {
  const [raw, edit] = useState<string>()
  return (
    <Field label={label} hint={hint}>
      <input
        type="number"
        inputMode={scale === 1 ? 'numeric' : 'decimal'}
        required={required}
        min={min / scale}
        max={max / scale}
        step={1 / scale}
        value={raw ?? (value == null ? '' : (value / scale).toFixed(Math.round(Math.log10(scale))))}
        onChange={(e) => {
          const el = e.currentTarget
          edit(el.value)
          if (el.value === '') clear?.()
          else if (el.validity.valid) set(Math.round(el.valueAsNumber * scale))
        }}
        onBlur={(e) => {
          if (e.currentTarget.validity.valid) edit(undefined)
        }}
      />
    </Field>
  )
}
export function Toggle({
  label,
  value,
  change,
  hint,
  disabled,
}: {
  label: string
  value: boolean
  change: (checked: boolean) => void
  hint?: string
  disabled?: boolean
}) {
  return (
    <label className="desk-toggle">
      <input type="checkbox" checked={value} disabled={disabled} onChange={(e) => change(e.target.checked)} />
      <span>
        {label}
        {hint && <small>{hint}</small>}
      </span>
    </label>
  )
}

export function Tabs<T extends string>({
  choices,
  value,
  change,
}: {
  choices: readonly (readonly [T, string])[]
  value: T
  change: (tab: T) => void
}) {
  return (
    <div className="desk-tabs">
      {choices.map(([tab, label]) => (
        <button type="button" aria-pressed={tab === value} key={tab} onClick={() => change(tab)}>
          {label}
        </button>
      ))}
    </div>
  )
}
export function PageHead({ title, children, count }: { title: string; children?: ReactNode; count?: number }) {
  return (
    <div className="desk-heading">
      <h2>
        {title}
        {count !== undefined && <small>{count}</small>}
      </h2>
      {children}
    </div>
  )
}

export function Modal({
  title,
  close,
  children,
  wide = false,
  busy = false,
  dirty = false,
}: {
  title: string
  close: () => void
  children: ReactNode
  wide?: boolean
  busy?: boolean
  dirty?: boolean
}) {
  const ref = useRef<HTMLDialogElement>(null)
  useDraftGuard(dirty,busy)
  const [confirm, ask] = useState(false)
  useLayoutEffect(() => {
    const dialog = ref.current!
    dialog.showModal()
    return () => dialog.close()
  }, [])
  function cancel() {
    if (busy) return
    if (confirm) ask(false)
    else if (dirty) ask(true)
    else close()
  }
  return (
    <dialog
      ref={ref}
      className="desk-dialog"
      onClose={keepOpen}
      data-wide={wide}
      aria-label={title}
      onCancel={(e) => {
        e.preventDefault()
        e.stopPropagation()
        cancel()
      }}
    >
      <header>
        <h2>{title}</h2>
        <button type="button" aria-label="Close" onClick={cancel} disabled={busy}>
          ×
        </button>
      </header>
      <div hidden={confirm}>{children}</div>
      {confirm && (
        <section className="desk-body">
          <h3>Discard unsaved changes?</h3>
          <div className="desk-actions">
            <button type="button" className="desk-button" onClick={() => ask(false)}>
              Keep editing
            </button>
            <button type="button" className="desk-danger" onClick={close}>
              Discard
            </button>
          </div>
        </section>
      )}
    </dialog>
  )
}
export function Editor({
  title,
  submit,
  close,
  task,
  children,
  action = 'Save',
  extra,
  disabled = false,
  danger = false,
  dirty = false,
  wide,
}: {
  title: string
  submit: () => void
  close: () => void
  task: Task
  children: ReactNode
  action?: string
  extra?: ReactNode
  disabled?: boolean
  danger?: boolean
  dirty?: boolean
  wide?: boolean
}) {
  return (
    <Modal title={title} close={close} busy={task.busy} dirty={dirty || task.uncertain} wide={wide}>
      <form
        className="desk-editor"
        autoComplete="off"
        onSubmit={(e) => {
          e.preventDefault()
          if (!task.locked && !disabled) submit()
        }}
      >
        <fieldset className="desk-body" disabled={task.locked}>
          {children}
        </fieldset>
        <Problem task={task} />
        <footer className="desk-actions">
          {extra}
          <button
            type="button"
            className="desk-button"
            disabled={task.busy}
            onClick={(e) =>
              e.currentTarget.closest('dialog')?.dispatchEvent(new Event('cancel', { cancelable: true }))
            }
          >
            {task.uncertain ? 'Close anyway' : 'Cancel'}
          </button>
          <button
            className={danger ? 'desk-danger' : 'desk-primary'}
            type="submit"
            disabled={disabled || task.locked}
          >
            {task.busy ? 'Saving…' : action}
          </button>
        </footer>
      </form>
    </Modal>
  )
}
