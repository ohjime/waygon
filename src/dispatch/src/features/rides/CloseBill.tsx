import { useRef, useState } from 'react'
import type { Charges, Reservation } from '../../core/models/rides.ts'
import type { Adjustment } from '../../core/repositories/operations.ts'
import { useDesk, useWrite } from '../../core/ui/desk.tsx'
import { Amounts } from '../../core/ui/Amounts.tsx'
import { Editor, Input, Numeric, Toggle } from '../../core/ui/Forms.tsx'

export function CloseBill({
  ride,
  close,
  done,
  blocked,
}: {
  blocked?: string
  ride: Reservation
  close: () => void
  done: () => void
}) {
  const { operations, describe } = useDesk()
  const [terms, set] = useState<Adjustment>({})
  const [preview, show] = useState<{ charges: Charges; terms: Adjustment }>()
  const previewing = useRef(false)
  const charges = preview?.charges
  const [pending, wait] = useState(false)
  const [error, fail] = useState('')
  const cmd = useWrite()
  const { payment } = ride.booking
  const review = !ride.fare || ride.reviewFare || terms.honorBookedMethod
  function patch(part: Adjustment) {
    if (previewing.current || preview || cmd.locked || blocked) return
    set({ ...terms, ...part })
    fail('')
    show(undefined)
  }
  async function next() {
    if (blocked || cmd.locked || previewing.current) return
    if (preview) {
      await cmd.save(
        (key) => operations.close(key, ride, preview.terms),
        'Billing closed for ' + ride.id + '.',
        done,
      )
      return
    }
    previewing.current = true
    wait(true)
    fail('')
    try {
      show({ terms, charges: await operations.billPreview(ride, terms) })
    } catch (e) {
      fail(describe(e))
    } finally {
      previewing.current = false
      wait(false)
    }
  }
  return (
    <Editor
      title={ride.id + ' · ' + payment}
      submit={() => void next()}
      close={close}
      task={cmd}
      disabled={pending}
      readOnly={pending}
      blocked={blocked}
      dirty={Object.keys(terms).length > 0}
      action={
        pending
          ? 'Calculating…'
          : !charges
            ? 'Review total'
            : payment === 'Cash'
              ? 'Confirm cash received'
              : 'Record & close'
      }
      extra={
        charges && (
          <button
            type="button"
            className="desk-button desk-left"
            disabled={cmd.locked || !!blocked}
            onClick={() => {
              cmd.clear()
              show(undefined)
            }}
          >
            Edit amounts
          </button>
        )
      }
    >
      {charges ? (
        <div className="desk-stack">
          <Amounts value={charges} />
          {terms.reviewNote && <p>{terms.reviewNote}</p>}
          <p>
            {payment === 'Cash'
              ? 'Confirm that the full cash amount has been received.'
              : payment === 'Invoice'
                ? 'This ride will be ready for a corporate invoice.'
                : payment === 'Credit'
                  ? 'Review the saved card and confirm the test payment in Billing after closing.'
                : 'This records an external fare for reconciliation.'}{' '}
            Closing creates a final billing entry. No card will be charged.
          </p>
        </div>
      ) : (
        <>
          <p>
            {ride.fare?.pendingEstimate
              ? 'Directions were unavailable. Enter the reviewed subtotal and a review note to close this fare.'
              : ride.reviewFare
                ? 'The driver changed the route. Review the fare and document your decision.'
                : !ride.fare
                  ? 'This trip predates saved fares. Provide a fare and a review note.'
                  : 'Use the booked fare or enter approved changes. Empty amounts keep the booked terms.'}
          </p>
          <div className="desk-grid">
            <Numeric
              label="Fare override ($)"
              required={!ride.fare || !!ride.fare.pendingEstimate}
              scale={100}
              value={terms.fareCents}
              set={(fareCents) => patch({ fareCents })}
              clear={() => patch({ fareCents: undefined })}
            />
            <Numeric
              label="Tip override ($)"
              scale={100}
              required={false}
              value={terms.tipCents}
              set={(tipCents) => patch({ tipCents })}
              clear={() => patch({ tipCents: undefined })}
            />
            <Numeric
              label="Waiting time (min)"
              value={terms.waitingMinutes ?? 0}
              max={10080}
              set={(waitingMinutes) => patch({ waitingMinutes })}
            />
            <Numeric
              label="Tolls ($)"
              scale={100}
              value={terms.tolls ?? 0}
              set={(tolls) => patch({ tolls })}
            />
          </div>
          <Toggle
            label="Additional surcharge"
            value={!!terms.extra}
            change={(on) => patch({ extra: on ? { label: '', amount: 0, taxable: true } : undefined })}
          />
          {terms.extra && (
            <div className="desk-grid">
              <Input
                label="Reason"
                required
                maxLength={100}
                value={terms.extra.label}
                set={(label) => patch({ extra: { ...terms.extra!, label } })}
              />
              <Numeric
                label="Amount ($)"
                scale={100}
                value={terms.extra.amount}
                set={(amount) => patch({ extra: { ...terms.extra!, amount } })}
              />
              <Toggle
                label="Taxable"
                value={terms.extra.taxable}
                change={(taxable) => patch({ extra: { ...terms.extra!, taxable } })}
              />
            </div>
          )}
          {ride.booking.accountId && (
            <Toggle
              label="Honour the original account terms"
              hint="Use only if the account or its payment permissions have changed."
              value={!!terms.honorBookedMethod}
              change={(honorBookedMethod) => patch({ honorBookedMethod })}
            />
          )}
          <Input
            label={review ? 'Review note (required)' : 'Review note'}
            value={terms.reviewNote}
            set={(reviewNote) => patch({ reviewNote })}
            required={!!review}
            maxLength={250}
          />
          {error && <p role="alert">{error}</p>}
        </>
      )}
    </Editor>
  )
}
