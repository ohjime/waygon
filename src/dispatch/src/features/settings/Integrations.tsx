import { useState } from 'react'
import type { Connections, Routing, Settings } from '../../core/repositories/operations.ts'
import { GoogleCanvas, RouteRetry, useGoogleRoute } from '../../core/ui/GoogleTrip.tsx'
import { Field, Numeric, Toggle } from '../../core/ui/Forms.tsx'
import { useData, useDesk } from '../../core/ui/desk.tsx'
import { LoadError, State } from '../../core/ui/Status.tsx'

const services = [
  ['push', 'Driver notifications', 'Native build and device permission required.'],
  ['sms', 'Passenger SMS', 'An approved sending number or messaging service is required.'],
  [
    'email',
    'Passenger email',
    'Use a verified sender. SendGrid and Resend use HTTPS. SMTP needs a host that allows mail ports.',
  ],
  ['payment', 'Hosted checkout', 'Uses a restricted API key and verified webhook events.'],
  ['maps', 'Search and routing', 'Google requests use the project’s Maps, Routes and Places quotas.'],
] as const
function ConnectionsPanel({ v }: { v: Connections }) {
  return (
    <>
      <div className="desk-connections">
        {services.map(([key, label, help]) => {
          const c = v[key]
          return (
            <div key={key}>
              <span>
                {label}
                <small>
                  {c.provider}
                  {key === 'payment' && c.enabled ? (v.livePayments ? ' · Live' : ' · Sandbox') : ''}
                </small>
              </span>
              <State
                value={
                  c.enabled
                    ? 'enabled'
                    : c.configured
                      ? 'configured · off'
                      : c.credential
                        ? 'incomplete'
                        : 'not connected'
                }
              />
              <small>{help}</small>
            </div>
          )
        })}
      </div>
      <p>
        {v.devices} registered devices · {v.pending} queued messages · {v.attention} delivery issues in the
        last 24 hours
      </p>
    </>
  )
}
// Deliberately independent of fleet data. This exercises the exact route
// renderer used for reservations, even in an empty fleet.
const sampleStops = [
  { address: 'Central Edmonton', point: { latitude: 53.5446, longitude: -113.4909 } },
  { address: 'West Edmonton', point: { latitude: 53.523, longitude: -113.6244 } },
]

function SampleRoute({ maps }: { maps: Routing }) {
  const { result, retry } = useGoogleRoute(maps, sampleStops)
  return (
    <figure className="settings-map">
      <figcaption>Sample route · Central Edmonton to West Edmonton</figcaption>
      <div>
        <GoogleCanvas maps={maps} data={result?.drawing} />
      </div>
      {result?.failed && <RouteRetry retry={retry} />}
      {result?.route?.warnings.map((text, i) => (
        <p key={i}>{text}</p>
      ))}
    </figure>
  )
}

function MapPreview({ maps }: { maps: Routing }) {
  const [open, setOpen] = useState(false)
  return (
    <div>
      <button type="button" className="desk-button" aria-expanded={open} onClick={() => setOpen(!open)}>
        {open ? 'Hide map preview' : 'Preview Google Maps'}
      </button>
      {open && <SampleRoute maps={maps} />}
    </div>
  )
}

export function Integrations({ value, change }: { value: Settings; change: (p: Partial<Settings>) => void }) {
  const { operations, routing, retryMaps } = useDesk()
  const { value: connections, error } = useData(operations.connections)
  return (
    <>
      <h3>Connected services</h3>
      <p>
        Provider keys and activation are managed privately on the server. These statuses show configuration
        only.
      </p>
      <LoadError error={error} />
      {connections ? <ConnectionsPanel v={connections} /> : !error && <p>Checking providers…</p>}
      <h3>Dispatch maps</h3>
      <Field
        label="Map and address search"
        hint="Applies to bookings, reservations, driver locations and pricing zones."
      >
        <select
          value={value.useLocalMaps ? 'local' : 'google'}
          onChange={(e) => change({ useLocalMaps: e.target.value === 'local' })}
        >
          <option value="google">Google Maps (default)</option>
          <option value="local">Edmonton streets (development)</option>
        </select>
      </Field>
      {!value.useLocalMaps && connections && !connections.maps.enabled && (
        <p>Google Maps is disabled on this server. Addresses can still be entered manually.</p>
      )}
      <p>
        Google Maps receives text you type for address suggestions. Selecting every stop or opening a
        reservation requests directions using the linked place IDs or selected coordinates.{' '}
        <a href="https://www.google.com/intl/en/help/terms_maps/" target="_blank" rel="noopener noreferrer">
          Terms
        </a>
        {' · '}
        <a href="https://policies.google.com/privacy" target="_blank" rel="noopener noreferrer">
          Privacy
        </a>
      </p>
      {!value.useLocalMaps && routing && <MapPreview maps={routing} />}
      {!value.useLocalMaps && retryMaps && (
        <button type="button" className="desk-link" onClick={retryMaps}>
          Retry map settings
        </button>
      )}
      <h3>Online booking widgets</h3>
      <p>
        These public forms collect requests for Dispatch to review. Each form has a separate link. Both work
        without a passenger account.
      </p>
      <Widget
        channel="customer"
        value={value.customerWidget}
        change={(customerWidget) => change({ customerWidget })}
      />
      <Widget
        channel="concierge"
        value={value.conciergeWidget}
        change={(conciergeWidget) => change({ conciergeWidget })}
      />
    </>
  )
}
function Widget({
  channel,
  value: v,
  change,
}: {
  channel: 'customer' | 'concierge'
  value: Settings['customerWidget']
  change: (v: Settings['customerWidget']) => void
}) {
  const { notify, references } = useDesk()
  const [fail, problem] = useState(false)
  const title = channel === 'customer' ? 'Customer' : 'Concierge'
  const saved =
    channel === 'customer' ? references?.settings.customerWidget : references?.settings.conciergeWidget
  const url = location.origin + '/schedule/' + channel
  const embed =
    '<iframe src="' +
    url +
    '" title="' +
    title +
    ' booking request" width="' +
    v.width +
    '" height="' +
    v.height +
    '" loading="lazy"></iframe>'
  async function copy(value: string) {
    try {
      await navigator.clipboard.writeText(value)
      problem(false)
      notify('Copied to clipboard.')
    } catch {
      problem(true)
    }
  }
  return (
    <div className="desk-widget">
      <Toggle
        label={title + ' requests'}
        value={v.enabled}
        change={(enabled) => change({ ...v, enabled })}
        hint="Save changes to update public access."
      />
      <div className="desk-grid">
        <Field label="Theme" wide>
          <select
            value={v.theme}
            onChange={(e) => change({ ...v, theme: e.target.value === 'night' ? 'night' : 'default' })}
          >
            <option value="default">Light</option>
            <option value="night">Dark</option>
          </select>
        </Field>
        <Numeric
          label="Width (px)"
          min={280}
          max={1920}
          value={v.width}
          set={(width) => change({ ...v, width })}
        />
        <Numeric
          label="Height (px)"
          min={400}
          max={2000}
          value={v.height}
          set={(height) => change({ ...v, height })}
        />
        <Field wide label="Embed code">
          <textarea rows={3} readOnly value={embed} onFocus={(e) => e.target.select()} />
        </Field>
        <div className="desk-choices wide">
          <button className="desk-button" type="button" onClick={() => void copy(embed)}>
            Copy embed code
          </button>
          <button className="desk-button" type="button" onClick={() => void copy(url)}>
            Copy link
          </button>
          {saved?.enabled && (
            <a className="desk-link" href={url} target="_blank" rel="noopener">
              Open saved form ↗
            </a>
          )}
        </div>
        {fail && (
          <div role="alert" className="wide">
            Select the embed code above or copy {url} manually.
          </div>
        )}
      </div>
    </div>
  )
}
