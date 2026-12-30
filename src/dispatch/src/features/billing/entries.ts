import type { Charge, AccountingAction, Invoice } from '../../core/repositories/operations.ts'
import { today } from '../../core/models/display.ts'

export const review = (r: Charge) => !!r.flags.length && !r.approvedAt
export const cardPending = (r: Charge) => r.cardState === 'preparing' || r.cardState === 'pending'
export const cardBlocked = (r: Charge) => cardPending(r) || r.cardState === 'paid' || r.creditLink === 'paid'
export const paymentLabel = (r: Charge) => r.credit ? 'Credit' : r.method
export const eligible = (r: Charge) =>
  r.method === 'Invoice' && !r.settledAt && !r.invoiceId && !review(r) && !!r.accountId
export function actions(r: Charge): AccountingAction[] {
  if (r.checkoutOpen) return r.checkoutUnresolved ? ['release'] : []
  if (review(r)) return ['approve']
  if (r.credit && !r.settledAt) return []
  if (!r.settledAt) return r.method === 'Invoice' ? [] : ['settle']
  if (r.dispute?.status === 'open') return ['won', 'lost']
  const choices: AccountingAction[] = []
  if (!r.dispute && r.charges.total > 0) choices.push('dispute')
  if (!r.payoutAt && (r.commission ?? 0) > 0 && r.dispute?.status !== 'lost') choices.push('payout')
  return choices
}
export function state(r: Charge) {
  if (r.credit && !r.settledAt && (r.cardState === 'paid' || r.creditLink === 'paid')) return 'sandbox paid'
  if (r.credit && cardPending(r)) return 'sandbox pending'
  if (r.checkoutOpen) return 'awaiting payment'
  if (r.dispute) return r.dispute.status
  if (r.settledAt) return 'settled'
  return review(r) ? 'flagged' : r.invoiceId ? 'invoiced' : 'unsettled'
}
export function commissionState(r: Charge) {
  if (r.payoutAt) return 'paid'
  if (!r.settledAt) return 'pending'
  return r.dispute && r.dispute.status !== 'won' ? 'held' : 'due'
}
export function invoiceState(i: Invoice) {
  return i.paidAt ? 'paid' : i.dueOn < today() ? 'overdue' : 'open'
}
export const labels: Record<AccountingAction, string> = {
  release: 'Release unresolved checkout',
  approve: 'Approve flags',
  settle: 'Record settlement',
  dispute: 'Open dispute',
  won: 'Mark won',
  lost: 'Mark lost',
  payout: 'Record payout',
}
