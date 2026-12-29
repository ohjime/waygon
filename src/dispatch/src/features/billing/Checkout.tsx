import { useState } from 'react'
import type { Charge, Connections, PaymentLink } from '../../core/repositories/operations.ts'
import { useDesk, useWrite } from '../../core/ui/desk.tsx'
import { money, when } from '../../core/models/display.ts'
import { Editor, Modal, Toggle } from '../../core/ui/Forms.tsx'

type Props = { blocked?: string; entry: Charge; config: Connections; cancel: () => void; done: () => void }
export function Checkout({ entry, config, cancel, done, blocked }: Props) {
  const task = useWrite()
  const { operations } = useDesk()
  const [confirmed, confirm] = useState(false)
  const [link, show] = useState<PaymentLink>()
  const [copied, copy] = useState('')
  const live = config.livePayments
  const amount = money(entry.charges.total)
  const title = config.payment.provider + ' · ' + (live ? 'Live payments' : 'Sandbox')
  if (link)
    return (
      <Modal sheet="compact" title={title} close={done}>
        <section className="desk-body">
          <p>
            {entry.id} · {amount} CAD · Expires {when(link.expires)}
          </p>
          <p>
            {link.live
              ? 'Share only with the authorized payer. Wait for provider confirmation before treating the balance as paid.'
              : 'A sandbox checkout can only simulate payment. Keep this link private and use synthetic data.'}
          </p>
          <label className="desk-field">
            Private checkout link
            <input readOnly type="url" value={link.url} onFocus={(e) => e.target.select()} />
          </label>
          {copied && <p role="status">{copied}</p>}
        </section>
        <div className="desk-actions">
          <button className="desk-button" onClick={done}>
            Close
          </button>
          <button
            className="desk-primary"
            onClick={async () => {
              try {
                await navigator.clipboard.writeText(link.url)
                copy('Copied.')
              } catch {
                copy('Select the field and copy the link manually.')
              }
            }}
          >
            Copy private link
          </button>
        </div>
      </Modal>
    )
  return (
    <Editor
      sheet="compact"
      title={title}
      blocked={blocked}
      action={entry.checkoutOpen ? 'Retrieve link' : 'Create private link'}
      close={cancel}
      task={task}
      disabled={!confirmed || !config.payment.enabled}
      danger={live}
      submit={() => void task.save((key) => operations.checkout(key, entry, live), '', show)}
    >
      <p>
        {entry.id} · {entry.passenger}
      </p>
      <p>
        {live
          ? 'This link allows the payer to make a real payment. Manual settlement pauses until the provider confirms payment or expiration.'
          : 'Test mode. Sandbox activity leaves the actual balance and driver earnings unchanged.'}
      </p>
      <p>
        Waygon won’t send this link automatically. Enter payment information only on the hosted payment page.
      </p>
      <Toggle
        value={confirmed}
        change={confirm}
        label={'Confirm ' + amount + ' CAD in ' + (live ? 'live' : 'sandbox') + ' mode'}
      />
    </Editor>
  )
}
