import { useState } from 'react'
import { money } from '../../core/models/display.ts'
import type { Charge } from '../../core/repositories/operations.ts'
import { CardLabel } from '../../core/ui/CardLabel.tsx'
import { useDesk, useWrite } from '../../core/ui/desk.tsx'
import { Editor, Toggle } from '../../core/ui/Forms.tsx'

export function cardMessage(state?: string) {
  switch (state) {
    case 'paid': return 'Sandbox payment succeeded. The real balance and driver earnings are unchanged.'
    case 'preparing':
    case 'pending': return 'Test payment pending. Check its status before another payment.'
    case 'declined': return 'The test card was declined. Review it or use a sandbox payment link.'
    case 'authentication_required': return 'The bank needs customer verification. Use a sandbox payment link.'
    case 'failed': return 'Card setup for this fare was interrupted before confirmation. Review the card before retrying.'
    default: return ''
  }
}

export function CardPayment({ entry, blocked, cancel, done }: {
  entry: Charge; blocked?: string; cancel: () => void; done: () => void
}) {
  const { operations, notify } = useDesk()
  const task = useWrite()
  const [confirmed, confirm] = useState(false)
  const amount = money(entry.charges.total) + ' CAD'
  return (
    <Editor sheet="compact" title="Charge saved card · Stripe sandbox" blocked={blocked}
      close={cancel} action={'Simulate ' + amount} task={task}
      disabled={!confirmed || !entry.cardAuthorization || !entry.cardLabel}
      submit={() => void task.save((key) => operations.chargeCard(key, entry, confirmed), '', (result) => {
        notify(cardMessage(result.state))
        done()
      })}>
      <p>{entry.id} · {entry.passenger}</p>
      {entry.cardLabel && <h3><CardLabel label={entry.cardLabel} /></h3>}
      <p>One test payment for this completed trip. No money moves and the real ledger stays unchanged.</p>
      <Toggle label={'Confirm ' + amount + ' on this saved card'} value={confirmed} change={confirm} />
    </Editor>
  )
}
