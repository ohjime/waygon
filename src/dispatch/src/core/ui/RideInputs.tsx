import type { Rule } from '../repositories/operations.ts'
import type { Booking } from '../models/rides.ts'
import { Field } from './Forms.tsx'
type Answers = NonNullable<Booking['answers']>
type Inputs = Rule['data']['inputs']

export function passengerRange(inputs: Inputs, capacity?: number) {
  const passengers = inputs?.find((f) => f.kind === 'Passengers')
  return { min: passengers?.min ?? 1, max: passengers?.max ?? capacity ?? 50 }
}

export function RideInputs({
  inputs,
  answers = [],
  change,
  compact = false,
}: {
  inputs: Inputs
  answers?: Answers
  change: (answers: Answers) => void
  compact?: boolean
}) {
  const removed = answers.filter((a) => !inputs?.some((i) => i.name === a.name))
  return (
    <>
      {inputs?.map((f) => {
        if (f.kind === 'Passengers') return null
        const value = answers.find((a) => a.name === f.name)?.value ?? ''
        const update = (text: string) => {
          const rest = answers.filter((a) => a.name !== f.name)
          change(text ? [...rest, { name: f.name, value: text }] : rest)
        }
        const number = f.kind === 'Number'
        const label = f.name + (f.required ? ' *' : '')
        const field =
          f.kind === 'Dropdown' ? (
            <select value={value} required={f.required} onChange={(e) => update(e.target.value)}>
              <option value="">Select…</option>
              {f.options?.map((option) => (
                <option key={option}>{option}</option>
              ))}
            </select>
          ) : (
            <input
              type={number ? 'number' : 'text'}
              required={f.required}
              maxLength={250}
              min={number ? (f.min ?? 0) : undefined}
              max={number ? (f.max ?? 999999) : undefined}
              placeholder={f.kind === 'Airport' ? 'Airport and flight number' : undefined}
              value={value}
              onChange={(e) => update(e.target.value)}
            />
          )
        return compact ? (
          <label key={f.name} className="ow-book-field">
            {label}
            {field}
          </label>
        ) : (
          <Field label={label} key={f.name} wide>
            {field}
          </Field>
        )
      })}
      {removed.map((a) => (
        <div key={a.name}>
          {a.name} · {a.value}{' '}
          <button
            type="button"
            className="desk-link"
            onClick={() => change(answers.filter((item) => item.name !== a.name))}
          >
            Remove old field
          </button>
        </div>
      ))}
    </>
  )
}
