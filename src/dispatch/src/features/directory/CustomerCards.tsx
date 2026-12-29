import { useCallback, useState } from 'react'
import { Problem, useCommand, useData, useDesk } from '../../core/ui/desk.tsx'
import type { Entry } from '../../core/repositories/operations.ts'
import { Toggle } from '../../core/ui/Forms.tsx'
import { LoadError } from '../../core/ui/Status.tsx'

function stripeLink(url: string, action: 'add' | 'manage') {
  try {
    const target = new URL(url)
    const expected = action === 'add' ? 'https://checkout.stripe.com' : 'https://billing.stripe.com'
    return target.origin === expected && !target.username && !target.password
  } catch {
    return false
  }
}

export function CustomerCards({ entry, dirty, addOnly }: { entry: Entry; dirty: boolean; addOnly: boolean }) {
  const { operations, describe } = useDesk()
  const [consent, agree] = useState(false)
  const [link, show] = useState('')
  const [cursor, go] = useState('')
  const { value, error, pending, retry } = useData(
    useCallback(
      async () => ({ cursor, page: await operations.processor('cards', entry.id, cursor || undefined) }),
      [operations, entry.id, cursor],
    ),
    false,
  )
  const page = value?.cursor === cursor && !error ? value?.page : null
  const task = useCommand(describe)
  function begin(action: 'add' | 'manage') {
    if ((addOnly && action !== 'add') || !page?.enabled || dirty || !consent || task.locked) return
    show('')
    void task.submit(
      async (key) => {
        const result = await operations.cardSession(key, entry, action, page.live, consent)
        if (!stripeLink(result.url, action)) throw new Error('Unexpected card setup response.')
        return result.url
      },
      (url) => {
        show(url)
        agree(false)
      },
    )
  }
  function refresh() {
    show('')
    agree(false)
    task.clear()
    if (cursor) go('')
    else retry()
  }
  const title = addOnly ? 'Add a card' : 'Saved cards'
  return (
    <section aria-label={title}>
      <h3>{title}</h3>
      <LoadError error={error} />
      {pending && <p role="status">Checking card setup…</p>}
      {page && !page.enabled && <p>Stripe is off. Card setup is unavailable.</p>}
      {page?.enabled && (
        <>
          <p>
            {page.live ? 'Live mode' : 'Test mode'} · Card details stay with Stripe. This does not charge the
            customer.
          </p>
          {addOnly ? null : page.cards?.length ? (
            <ul>
              {page.cards.map((card, i) => (
                <li key={i}>
                  {card.brand} •••• {card.last4} · {card.funding} · Expires{' '}
                  {String(card.month).padStart(2, '0')}/{card.year}
                </li>
              ))}
            </ul>
          ) : (
            <p>No saved cards.</p>
          )}
          {!addOnly && page.next && (
            <button
              type="button"
              className="desk-link"
              disabled={task.locked || pending}
              onClick={() => go(page.next!)}
            >
              More cards
            </button>
          )}
          {dirty ? (
            <p>Save customer changes and reopen to continue.</p>
          ) : link ? (
            <p>
              <a className="desk-link" href={link} target="_blank" rel="noopener noreferrer">
                Continue in Stripe ↗
              </a>{' '}
              · Refresh cards when finished.
            </p>
          ) : (
            <>
              <Toggle
                label={
                  addOnly
                    ? 'The customer authorizes adding this card'
                    : 'The customer authorizes this card setup or change'
                }
                value={consent}
                change={agree}
                disabled={task.locked}
              />
              <div className="desk-choices">
                <button
                  type="button"
                  className="desk-button"
                  disabled={!consent || task.locked || pending}
                  onClick={() => begin('add')}
                >
                  Add card
                </button>
                {!addOnly && page.linked && (
                  <button
                    type="button"
                    className="desk-button"
                    disabled={!consent || task.locked || pending}
                    onClick={() => begin('manage')}
                  >
                    Update default card
                  </button>
                )}
              </div>
            </>
          )}
        </>
      )}
      <Problem task={task} review={refresh} />
      {(page?.enabled || error) && (
        <button type="button" className="desk-link" disabled={pending || task.locked} onClick={refresh}>
          Refresh cards
        </button>
      )}
    </section>
  )
}
