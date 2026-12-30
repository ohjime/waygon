import amex from './card-logos/amex.svg?no-inline'
import diners from './card-logos/diners.svg?no-inline'
import discover from './card-logos/discover.svg?no-inline'
import elo from './card-logos/elo.svg?no-inline'
import jcb from './card-logos/jcb.svg?no-inline'
import maestro from './card-logos/maestro.svg?no-inline'
import mastercard from './card-logos/mastercard.svg?no-inline'
import unionpay from './card-logos/unionpay.svg?no-inline'
import visa from './card-logos/visa.svg?no-inline'
import './cardLabel.css'

// Keep the asset URLs local and independent of provider-supplied text.
const logos = new Map<string, [string, string]>([
  ['visa', ['Visa', visa]],
  ['mastercard', ['Mastercard', mastercard]],
  ['amex', ['American Express', amex]],
  ['americanexpress', ['American Express', amex]],
  ['diners', ['Diners Club', diners]],
  ['dinersclub', ['Diners Club', diners]],
  ['discover', ['Discover', discover]],
  ['jcb', ['JCB', jcb]],
  ['unionpay', ['UnionPay', unionpay]],
  ['maestro', ['Maestro', maestro]],
  ['elo', ['Elo', elo]],
])

export function CardLabel({ label }: { label: string }) {
  const match = /^([a-z][a-z ._-]{0,39}) •••• ([0-9]{4})$/i.exec(label)
  if (!match) return <>Saved card</>
  const [, brand, digits] = match
  const logo = logos.get(brand.toLowerCase().replace(/[ ._-]/g, ''))
  if (!logo) return <>{brand.toLowerCase() === 'unknown' ? 'Card' : brand} •••• {digits}</>
  return (
    <span className="saved-card-label">
      <img src={logo[1]} alt={logo[0]} width="48" height="31" />
      <span aria-hidden="true">•••• {digits}</span>
      <span className="card-digits">ending in {digits}</span>
    </span>
  )
}
