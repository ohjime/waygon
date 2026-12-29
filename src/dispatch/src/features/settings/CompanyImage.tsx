import { useEffect, useRef, useState } from 'react'
import type { Settings } from '../../core/repositories/operations.ts'

import { scaleImage } from '../../core/ui/scaleImage.ts'

type Images = NonNullable<Settings['branding']>
export function CompanyImage({
  kind,
  value,
  set,
}: {
  kind: keyof Images
  value?: string
  set: (value: string) => void
}) {
  const [status, message] = useState('')
  const logo = kind === 'logo'
  const label = logo ? 'Company logo' : 'Email banner image'
  const active = useRef(0)
  useEffect(
    () => () => {
      active.current++
    },
    [],
  )
  return (
    <div className="company-image">
      <label className="desk-field">
        <span>{label}</span>
        {value && <img src={value} alt={label + ' preview'} />}
        <input
          type="file"
          accept="image/png,image/jpeg"
          onChange={async (e) => {
            const file = e.currentTarget.files?.[0]
            if (!file) return
            const request = ++active.current
            e.currentTarget.value = ''
            message('Preparing image…')
            try {
              const image = await scaleImage(file, logo)
              if (request === active.current) {
                set(image)
                message('')
              }
            } catch (error) {
              if (request === active.current)
                message(
                  error instanceof Error && !(error instanceof DOMException)
                    ? error.message
                    : 'Choose a valid PNG or JPEG.',
                )
            }
          }}
        />
        <small>PNG or JPEG · Up to 8 MB · {logo ? '320 × 320' : '960 × 320'} px</small>
      </label>
      {status && <small role="status">{status}</small>}
      {value && (
        <button
          className="desk-link"
          type="button"
          onClick={() => {
            active.current++
            message('')
            set('')
          }}
        >
          Remove {label.toLowerCase()}
        </button>
      )}
    </div>
  )
}
