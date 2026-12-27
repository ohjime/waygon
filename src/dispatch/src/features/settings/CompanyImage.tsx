import { useEffect, useRef, useState } from 'react'
import type { Settings } from '../../core/repositories/operations.ts'

type Images = NonNullable<Settings['branding']>
async function scale(file: File, logo: boolean) {
  if (!['image/jpeg', 'image/png'].includes(file.type) || file.size > 8 * 1024 * 1024)
    throw new Error('Choose a PNG or JPEG up to 8 MB.')
  const raster = await createImageBitmap(file)
  try {
    const ratio = Math.min(1, (logo ? 320 : 960) / raster.width, 320 / raster.height)
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(raster.width * ratio))
    canvas.height = Math.max(1, Math.round(raster.height * ratio))
    const context = canvas.getContext('2d')
    if (!context) throw new Error('Image preview unavailable.')
    context.drawImage(raster, 0, 0, canvas.width, canvas.height)
    const limit = logo ? 90000 : 227000
    const png = canvas.toDataURL('image/png')
    if (png.length <= limit) return png
    context.globalCompositeOperation = 'destination-over'
    context.fillStyle = 'white'
    context.fillRect(0, 0, canvas.width, canvas.height)
    const jpeg = canvas.toDataURL('image/jpeg', 0.85)
    if (jpeg.length > limit) throw new Error('Try a smaller image.')
    return jpeg
  } finally {
    raster.close()
  }
}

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
              const image = await scale(file, logo)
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
