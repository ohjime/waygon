import './booking.css'

export function Field({ label, hint = '', value = '' }: { label: string; hint?: string; value?: string }) {
  return (
    <label className="ow-book-field">
      {label}
      <input readOnly placeholder={hint} value={value} />
    </label>
  )
}

function Contact() {
  return (
    <div>
      <h3 className="ow-passenger">Passenger</h3>
      <div className="ow-book-contact">
        <button type="button" className="ow-book-choice">Search for an existing customer here...</button>
        <div className="ow-book-phones">
          <label className="ow-book-field">
            Phone *
            <span className="ow-book-phone">
              <span aria-hidden="true">🇨🇦 ▾</span>
              <input readOnly placeholder="(506) 234-5678" />
            </span>
          </label>
          <Field label="Phone Ext" />
        </div>
        <Field label="First Name *" hint="First Name" />
        <Field label="Last Name *" hint="Last Name" />
        <Field label="External Id" hint="External ID" />
        <Field label="Email" hint="example@domain.com" />
      </div>
    </div>
  )
}

export function Clock({ hour, minute, period }: { hour: string; minute: string; period: string }) {
  return (
    <div className="ow-book-clock">
      <span>{hour}</span><b>:</b><span>{minute}</span><button disabled type="button">{period}</button>
    </div>
  )
}

function Pickup() {
  return (
    <div className="ow-book-pickup">
      <h3>
        <svg aria-hidden="true" width="10" height="14" viewBox="0 0 10 14" fill="currentColor">
          <path fillRule="evenodd" d="M5 14C4 12 0 7.5 0 5a5 5 0 0 1 10 0c0 2.5-4 7-5 9Zm0-11a2 2 0 1 0 0 4 2 2 0 0 0 0-4Z" />
        </svg>
        Ride Details
      </h3>
      <div className="ow-book-datetime">
        <Field label="Pickup Date/Time *" value="December 25, 2026" />
        <Clock hour="01" minute="20" period="AM" />
      </div>
      <Field label="Pickup Location *" hint="Enter a start address" />
      <Field label="Destination" hint="Enter an address" />
      <Field label="External Trip Id" />
    </div>
  )
}

function Service() {
  return (
    <div className="ow-book-service">
      <div className="ow-book-modes">
        <h3><span aria-hidden="true">⚙︎</span>Service Details</h3>
        <button type="button">In-House</button>
        <button type="button">Farm-Out</button>
      </div>
      <div className="ow-book-field">
        Pick A Service
        <button type="button" className="ow-book-choice">OPEN WAGON Accessible Services</button>
      </div>
      <Field label="Passengers" value="1" />
      <Field label="Coupon Code" />
      <label className="ow-book-field">
        Customer's Notes
        <textarea readOnly placeholder="Visible to dispatchers, drivers and customers" />
      </label>
      <label className="ow-book-field">
        Internal Notes
        <textarea readOnly className="ow-book-internal" placeholder="Only visible to dispatchers" />
      </label>
      <label className="ow-book-override">
        <input type="checkbox" /> Override pricing <span aria-hidden="true">?</span>
      </label>
      <h3>
        <svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.7">
          <circle cx="8" cy="8" r="7" /><path d="M1 6q7-2 14 0M8 15V8L1 6m7 2 7-2" />
        </svg>
        Driver
      </h3>
      <button type="button" className="ow-book-choice">
        <svg aria-hidden="true" width="11" height="11" viewBox="0 0 11 11" fill="none" stroke="currentColor" strokeWidth="1.6">
          <circle cx="4" cy="4" r="3.2" /><path d="m6 6 4.5 4.5" />
        </svg>
        No driver assigned. Click to select a driver...
      </button>
      <label className="ow-book-field">
        Driver's Notes
        <textarea readOnly placeholder="Visible to dispatchers and drivers only" />
      </label>
    </div>
  )
}

export function Booking({ onClose }: { onClose: () => void }) {
  return (
    <>
      <header className="ow-book-head">
        <h2>New Booking</h2>
        <button type="button" aria-label="Close new booking" onClick={onClose}>×</button>
      </header>
      <div className="ow-book-scroll">
        <fieldset disabled className="ow-book-grid">
          <Contact />
          <Pickup />
          <Service />
          <div className="ow-book-payment">
            <h3>
              <svg aria-hidden="true" width="15" height="12" viewBox="0 0 15 12" fill="none" stroke="currentColor">
                <rect x=".5" y=".5" width="14" height="11" rx="1" /><path strokeWidth="2" d="M1 4h13M2 8h5" />
              </svg>
              Payment Method
            </h3>
            <label className="ow-book-field">
              Payment Method
              <select><option>External</option></select>
            </label>
          </div>
        </fieldset>
      </div>
      <footer className="ow-book-foot">
        <button type="button" onClick={onClose}><span aria-hidden="true">⊘</span> Cancel</button>
        <button type="button" disabled>
          <svg aria-hidden="true" width="16" height="15" viewBox="0 0 16 15" fill="none" stroke="currentColor">
            <ellipse cx="6" cy="3" rx="5" ry="2" /><path d="M1 3v8c0 3 10 3 10 0V3M1 6c0 3 10 3 10 0M1 8c0 3 10 3 10 0M11 7q8 3 0 4m4-2v3q-1 3-9 2" />
          </svg>
          Quote
        </button>
        <button type="button" disabled aria-label="Refresh">⟳</button>
        <button type="button" disabled><span aria-hidden="true">✔︎</span> Book Ride</button>
        <button type="button" disabled aria-label="More booking options">⌃</button>
      </footer>
    </>
  )
}
