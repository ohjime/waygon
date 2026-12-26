import { keepOpen, useDraftGuard } from './guard.ts'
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
export function Numeric({ label, hint, ...props }: NumericProps) {
  return (
    <Field label={label} hint={hint}>
      <NumberInput key={[props.min, props.max, props.scale].join(':')} {...props} />
    </Field>
  )
}
export function NumberInput({
  value,
  set,
  min = 0,
  max = 9999999,
  scale = 1,
  accessibleName,
  clear,
  required = true,
}: Omit<NumericProps, 'label' | 'hint'> & { accessibleName?: string }) {
  // Retain an unfinished decimal while editing. A changed value from a
  // route estimate, reset or service selection always takes precedence.
  const [input, edit] = useState<{ text: string; expected?: number }>()
  const current = input && input.expected === value
  if (input && !current) edit(undefined)
  return (
    <input
      aria-label={accessibleName}
      type="number"
      inputMode={scale === 1 ? 'numeric' : 'decimal'}
      required={required}
      min={min / scale}
      max={max / scale}
      step={1 / scale}
      value={current ? input.text : value == null ? '' : (value / scale).toFixed(Math.round(Math.log10(scale)))}
      onChange={(e) => {
        const el = e.currentTarget
        const text = el.value
        if (el.validity.badInput || (text !== '' && !el.validity.valid)) {
          edit({ text, expected: value })
        } else if (text === '') {
          edit({ text, expected: clear ? undefined : value })
          clear?.()
        } else {
          const expected = Math.round(el.valueAsNumber * scale)
          edit({ text, expected })
          set(expected)
        }
      }}
      onBlur={(e) => {
        if (e.currentTarget.validity.valid) edit(undefined)
      }}
    />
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
  uncertain = false,
}: {
  title: string
  close: () => void
  children: ReactNode
  wide?: boolean
  busy?: boolean
  dirty?: boolean
  uncertain?: boolean
}) {
  const ref = useRef<HTMLDialogElement>(null)
  useDraftGuard(dirty, busy, uncertain)
  const [confirm, ask] = useState(false)
  useLayoutEffect(() => {
    const dialog = ref.current!
    dialog.showModal()
    return () => dialog.close()
  }, [])
  function cancel() {
    if (busy) return
    if (confirm) ask(false)
    else if (dirty || uncertain) ask(true)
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
          <h3>{uncertain ? 'Close without confirming the result?' : 'Discard unsaved changes?'}</h3>
          {uncertain && (
            <p>The server may have saved this request. Check the saved records before submitting it again.</p>
          )}
          <div className="desk-actions">
            <button type="button" className="desk-button" onClick={() => ask(false)}>
              {uncertain ? 'Return to request' : 'Keep editing'}
            </button>
            <button type="button" className="desk-danger" onClick={close}>
              {uncertain ? 'Close and check records' : 'Discard'}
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
  readOnly = false,
  blocked,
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
  readOnly?: boolean
  blocked?: string
  danger?: boolean
  dirty?: boolean
  wide?: boolean
}) {
  return (
    <Modal title={title} close={close} busy={task.busy} dirty={dirty} uncertain={task.uncertain} wide={wide}>
      <form
        className="desk-editor"
        autoComplete="off"
        onSubmit={(e) => {
          e.preventDefault()
          if (!task.locked && !disabled && !blocked) submit()
        }}
      >
        {blocked && (
          <div role="alert" className="desk-problem">
            {blocked}
          </div>
        )}
        <fieldset className="desk-body" disabled={readOnly || !!blocked || task.locked}>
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
            disabled={disabled || !!blocked || task.locked}
          >
            {task.busy ? 'Saving…' : action}
          </button>
        </footer>
      </form>
    </Modal>
  )
}
