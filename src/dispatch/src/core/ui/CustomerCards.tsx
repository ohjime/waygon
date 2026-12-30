import { useCallback, useEffect, useRef, useState } from 'react'
import type { Entry, SavedCard } from '../repositories/operations.ts'
import { CardLabel } from './CardLabel.tsx'
import { Problem, useCommand, useData, useDesk } from './desk.tsx'
import { Toggle } from './Forms.tsx'
import { LoadError } from './Status.tsx'
import './customerCards.css'

function stripeLink(url: string, action: 'add' | 'manage') {
  try {
    const target = new URL(url)
    const expected = action === 'add' ? 'https://checkout.stripe.com' : 'https://billing.stripe.com'
    return target.origin === expected && !target.username && !target.password
  } catch {
    return false
  }
}

type Props = {
  entry: Entry
  dirty?: boolean
  addOnly?: boolean
  selected?: string
  choose?: (authorization?: string) => void
  preview?: boolean
}

export function CustomerCards({ entry, dirty, addOnly, selected, choose, preview }: Props) {
  const { operations, describe } = useDesk()
  const [consent, agree] = useState(false)
  const [link, show] = useState('')
  const opened = useRef(false)
  const [editing, edit] = useState<string>()
  const [confirmed, confirm] = useState(false)
  const { value, error, pending, retry } = useData(
    useCallback(async () => ({
      id: entry.id, page: await operations.processor('cards', entry.id),
    }), [operations, entry.id]),
    false,
  )
  const page = value?.id === entry.id && !error ? value.page : null
  const task = useCommand(describe)
  const locked = task.locked || pending || dirty
  const available = page?.enabled && (!choose || !page.live)
  const selection = available && page?.cards?.some((c) => c.authorization === selected && !c.expired)
  useEffect(() => {
    if (selected && !pending && !selection) choose?.()
  }, [selected, choose, pending, selection])
  useEffect(() => {
    if (!link) return
    // A tab switch before opening Stripe must not consume the setup link.
    // Returning only re-reads saved cards. It never grants consent or pays.
    function returned() {
      if (!opened.current || document.hidden) return
      opened.current = false
      show('')
      retry()
    }
    // Accept only a refresh hint in a visible tab which opened a Stripe link.
    const returns = new BroadcastChannel('waygon-stripe-return')
    returns.onmessage = ({ data }) => {
      if (data === 'refresh') returned()
    }
    window.addEventListener('focus', returned)
    window.addEventListener('pageshow', returned)
    document.addEventListener('visibilitychange', returned)
    return () => {
      opened.current = false
      returns.close()
      window.removeEventListener('focus', returned)
      window.removeEventListener('pageshow', returned)
      document.removeEventListener('visibilitychange', returned)
    }
  }, [link, retry])

  function begin(action: 'add' | 'manage') {
    if ((addOnly && action !== 'add') || !available || !page || !consent || locked) return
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
    confirm(false)
    edit(undefined)
    task.clear()
    retry()
  }
  function permission(card: SavedCard) {
    if (locked || !confirmed || !page?.enabled || page.live || !card.choice || addOnly) return
    void task.submit(
      (key) => operations.cardPermission(key, entry, card, confirmed),
      () => {
        if (card.authorization && card.authorization === selected) choose?.()
        refresh()
      },
    )
  }

  if (preview) {
    if (!available || pending || !page?.cards?.length) return null
    return <small className="desk-muted">{page.cards.length === 1 ? '1 saved card' : page.cards.length + ' saved cards'} · Choose Credit to view</small>
  }
  const title = choose ? 'Credit card' : addOnly ? 'Add a card' : 'Saved cards'
  return (
    <section className="customer-cards" aria-label={title}>
      <div className="card-heading">
        <strong>{title}</strong>
        {page?.enabled && <span>{page.live ? 'Live mode' : 'Stripe sandbox'}</span>}
      </div>
      <LoadError error={error} />
      {pending && <p role="status">Checking cards…</p>}
      {page && !page.enabled && <p>Stripe is off. Card setup is unavailable.</p>}
      {choose && page?.live && <p>Credit bookings are available in the sandbox only.</p>}
      {available && page && (
        <>
          {!addOnly && (page.cards?.length ? (
            <ul>
              {page.cards.map((card, i) => {
                const label = <CardLabel label={card.brand + ' •••• ' + card.last4} />
                const active = !!card.authorization && !card.expired
                const revoke = !!card.authorization
                const editingThis = !!editing && card.choice === editing
                return (
                  <li key={card.choice ?? i} data-selected={!!choose && active && selected === card.authorization}>
                    <div className="card-heading">
                      {choose && active ? (
                        <label>
                          <input type="radio" name="saved-card" checked={selected === card.authorization}
                            disabled={locked || !!editing} onChange={() => choose(card.authorization)} />
                          {label}
                        </label>
                      ) : <strong>{label}</strong>}
                      {card.expired ? <span>Expired</span> : active ? <span>Authorized</span> : null}
                    </div>
                    {!page.live && card.choice && (!card.expired || revoke) && !(choose && revoke) && (
                      editingThis ? (
                        <div className="card-consent">
                          <p>{revoke
                            ? 'This stops new charges to this card, including trips already booked. The card stays in Stripe.'
                            : 'One CAD payment after each completed trip booked with this card. The final fare includes adjustments and taxes. Permission lasts until revoked.'}</p>
                          <Toggle value={confirmed} change={confirm} disabled={locked}
                            label={revoke ? 'Stop future trip payments' : 'I have the customer’s written permission for these payments'} />
                          <div className="desk-choices">
                            <button type="button" className="desk-button" disabled={locked || !confirmed}
                              onClick={() => permission(card)}>{revoke ? 'Revoke permission' : 'Save permission'}</button>
                            <button type="button" className="desk-link" disabled={task.locked}
                              onClick={() => edit(undefined)}>Cancel</button>
                          </div>
                        </div>
                      ) : (
                        <button type="button" className="desk-link" disabled={locked || !!link}
                          onClick={() => { edit(card.choice); confirm(false); agree(false) }}>
                          {revoke ? 'Revoke trip permission' : 'Authorize trip payments'}
                        </button>
                      )
                    )}
                  </li>
                )
              })}
            </ul>
          ) : <p>No saved cards.</p>)}
          {choose && !selected && <p>Select an authorized card to book, or choose another payment method.</p>}
          {dirty ? (
            <p>Save customer changes and reopen to continue.</p>
          ) : link ? (
            <p>
              <a className="desk-link" href={link} target="_blank" rel="noopener noreferrer"
                onClick={() => { opened.current = true }}>
                Continue in Stripe ↗
              </a>{' '}
              · Cards refresh when you return.
            </p>
          ) : !editing && (
            <>
              <p>Enter card details only in Stripe. Adding a card makes no payment.</p>
              <Toggle
                label={addOnly || choose ? 'The customer authorizes adding this card' : 'The customer authorizes this card setup or change'}
                value={consent}
                change={agree}
                disabled={locked}
              />
              <div className="desk-choices">
                <button type="button" className="desk-button" disabled={!consent || locked} onClick={() => begin('add')}>
                  {choose ? 'Add new credit card' : 'Add card'}
                </button>
                {!addOnly && !choose && page.linked && (
                  <button type="button" className="desk-button" disabled={!consent || locked} onClick={() => begin('manage')}>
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
