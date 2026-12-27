import { useState } from 'react'
import { emptyRates } from '../../core/models/rates.ts'
import type { Rule } from '../../core/repositories/operations.ts'
import { Problem, useDesk, useWrite } from '../../core/ui/desk.tsx'
import { Field, Input, Modal } from '../../core/ui/Forms.tsx'
import { Confirm } from '../../core/ui/Status.tsx'

export function ToggleArchive({ rule, close, done }: { rule: Rule; close: () => void; done: () => void }) {
  const { operations } = useDesk()
  const label = rule.kind === 'service' ? 'Service Level' : rule.kind === 'coupon' ? 'Coupon' : 'Rate Group'
  const action = rule.archived ? 'Restore' : 'Delete'
  return (
    <Confirm
      title={action + ' ' + label + '?'}
      action={action}
      close={close}
      done={done}
      danger={!rule.archived}
      save={(key) => operations.saveRule(key, { ...rule, archived: !rule.archived })}
      notice={label + (rule.archived ? ' restored.' : ' deleted.')}
    >
      <p>
        {rule.archived
          ? 'Make ' + rule.data.name + ' available for new bookings?'
          : 'Remove ' +
            rule.data.name +
            ' from new bookings? You can restore it later. Existing fares will be kept.'}
      </p>
    </Confirm>
  )
}

type NameProps = {
  service: boolean
  rule?: Rule
  close: () => void
  done: (saved: Rule) => void
  local?: boolean
}
export function NameDialog({ service, rule, close, done, local }: NameProps) {
  const { operations } = useDesk()
  const task = useWrite()
  const [initial] = useState<Rule>(
    () =>
      rule ?? {
        id: '',
        kind: service ? 'service' : 'group',
        archived: false,
        version: 0,
        data: service
          ? {
              name: '',
              rates: { ...emptyRates, mode: 'custom' },
              capacity: 4,
              defaultPayment: 'External',
              roundTrip: true,
            }
          : { name: '' },
      },
  )
  const [name, rename] = useState(initial.data.name)
  const [description, describe] = useState(initial.data.description ?? '')
  const label = service ? 'Service Level' : 'Rate Group'
  const dirty = name !== initial.data.name || description !== (initial.data.description ?? '')
  const save = () => {
    if (!name.trim() || task.locked || !dirty) return
    const next = { ...initial, data: { ...initial.data, name: name.trim(), description: description.trim() } }
    if (local) done(next)
    else
      void task.save(
        (key) => operations.saveRule(key, next),
        label + (rule ? ' saved.' : ' created.'),
        (saved) => done({ ...next, ...saved }),
      )
  }
  return (
    <Modal
      title={(rule ? 'Edit ' : 'New ') + label}
      close={close}
      busy={task.busy}
      uncertain={task.uncertain}
      dirty={dirty}
    >
      <form
        className="price-dialog"
        onSubmit={(e) => {
          e.preventDefault()
          save()
        }}
      >
        <fieldset className="desk-body" disabled={task.locked}>
          <Input
            label="Name *"
            placeholder={service ? 'e.g. Sedan Service' : 'e.g. Airport rates'}
            required
            maxLength={120}
            value={name}
            set={rename}
          />
          <Field label="Description">
            <textarea
              placeholder={
                service ? 'e.g. Up to 4 passengers and 2 pieces of luggage' : 'Visible only to admins'
              }
              rows={3}
              value={description}
              onChange={(e) => describe(e.target.value)}
              maxLength={500}
            />
          </Field>
        </fieldset>
        <Problem task={task} review={close} />
        <footer className="desk-actions">
          <button
            type="button"
            className="price-button orange"
            disabled={task.busy}
            onClick={(e) =>
              e.currentTarget.closest('dialog')?.dispatchEvent(new Event('cancel', { cancelable: true }))
            }
          >
            Cancel
          </button>
          <button className="price-button green" disabled={task.locked || !name.trim() || !dirty}>
            {rule ? (local ? 'Apply' : 'Save') : 'Create'}
          </button>
        </footer>
      </form>
    </Modal>
  )
}
