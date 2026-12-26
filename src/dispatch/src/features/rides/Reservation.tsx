import { Clock, Field } from './Booking.tsx'
import './reservation.css'

// A fixed preview. All rows share this fictional reservation, including its map.
function RouteMap() {
  return (
    <svg className="ow-res-map" role="img" aria-label="Sample route from Northview Centre to Westlake Clinic"
      viewBox="0 0 384 165" preserveAspectRatio="xMidYMid slice">
      <defs>
        <pattern id="ow-res-grid" width="42" height="27" patternUnits="userSpaceOnUse" patternTransform="rotate(-13)">
          <rect width="42" height="27" fill="#292f33" />
          <path d="M0 0H42V27H0ZM21 0V27" fill="none" stroke="#434b50" strokeWidth="1.6" />
          <path d="M3 6H16M25 20H39M34 11H40" stroke="#30383e" strokeWidth="5" />
        </pattern>
        <path id="ow-res-road" d="M-8 86L109 59Q125 55 142 57L250 70L402 35M100 -8L144 180M276 -7L297 82L289 170M-8 149L160 111Q178 107 207 113L391 133" />
        <path id="ow-res-trip" d="M74 46L78 66L109 59Q125 55 142 57L250 70L291 61L297 82L294 105L337 110" />
        <g id="ow-res-pin">
          <path d="M0 0Q-10 -11 -10 -17A10 10 0 0 1 10 -17Q10 -11 0 0" stroke="#182227" strokeWidth="1.3" />
          <circle cy="-17" r="3.8" fill="#fff" />
        </g>
      </defs>
      <rect width="384" height="165" fill="url(#ow-res-grid)" />
      <path d="M0 5L37 0L46 38L0 49ZM315 165L322 128L371 134L376 165ZM144 0H198L201 31L153 35Z" fill="#264b36" />
      <path d="M218 -10C254 49 175 54 204 91S275 135 232 178" fill="none" stroke="#224934" strokeWidth="38" />
      <path d="M218 -10C254 49 175 54 204 91S275 135 232 178" fill="none" stroke="#195475" strokeWidth="21" />
      <g fill="none" strokeLinejoin="round">
        <use href="#ow-res-road" stroke="#22292b" strokeWidth="7" />
        <use href="#ow-res-road" stroke="#75726b" strokeWidth="4" />
        <use href="#ow-res-trip" stroke="#163c72" strokeWidth="6" />
        <use href="#ow-res-trip" stroke="#508ff7" strokeWidth="4" />
      </g>
      <g fontSize="9" fill="#cdd5d9" stroke="#20272d" strokeWidth="2.5" paintOrder="stroke">
        <text x="87" y="31">Northview Centre</text>
        <text x="251" y="94">Westlake Clinic</text>
        <text x="42" y="115" transform="rotate(-13 42 115)">Cedar Ave</text>
        <text x="280" y="141" transform="rotate(6 280 141)">Birch St</text>
        <text x="158" y="24" fill="#a2cba1">Pine Park</text>
      </g>
      <use href="#ow-res-pin" x="74" y="46" fill="#5da54a" />
      <use href="#ow-res-pin" x="337" y="110" fill="#df584d" />
      <rect x="352" y="8" width="24" height="48" rx="2" fill="#202427" />
      <path d="M354 32H374" stroke="#505456" />
      <path d="M358 20H370M364 14V26M358 44H370" stroke="#c3cbcf" strokeWidth="2" />
    </svg>
  )
}

function PassengerAndDriver() {
  return (
    <div>
      <h3 className="ow-passenger">Passenger</h3>
      <div className="ow-res-contacts">
        <span>Customer <b>P1 ↗</b></span>
      </div>
      <h3><span aria-hidden="true">⚙︎</span>Service Details</h3>
      <div className="ow-book-field">Service<button type="button" className="ow-book-choice">Accessible Van</button></div>
      <div className="ow-res-pair">
        <Field label="Passengers" value="1" />
        <Field label="Passenger Name" value="P1" />
        <Field label="Booked By" value="Dispatcher" />
        <Field label="Coupon Code" />
      </div>
      <label className="ow-book-field">
        Customer's Notes
        <textarea readOnly value="Please meet at the main entrance." />
      </label>
      <label className="ow-book-field">
        Internal Notes
        <textarea readOnly className="ow-book-internal" placeholder="Only visible to dispatchers" />
      </label>
      <h3><span aria-hidden="true">◉</span>Driver</h3>
      <button type="button" className="ow-book-choice">
        <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.5">
          <circle cx="4.5" cy="4.5" r="3.5" /><path d="m7 7 4 4" />
        </svg>
        D1
      </button>
      <div className="ow-res-assignment">
        <label><input type="radio" name="assignment" /> Offered</label>
        <label><input type="radio" name="assignment" defaultChecked /> Confirmed</label>
      </div>
      <label className="ow-book-field">
        Driver's Notes
        <textarea readOnly placeholder="Visible to dispatchers and drivers only" />
      </label>
      <button type="button" className="ow-res-log">▸ &nbsp;Notification Logs</button>
    </div>
  )
}

function Pricing() {
  return (
    <>
      <h3><span aria-hidden="true">$</span>Pricing</h3>
      <div className="ow-res-pair">
        <Field label="Base Fare" value="10.00" />
        <Field label="Minimum Fare" value="15.00" />
        <label className="ow-book-field">Distance Rate
          <span className="ow-res-rate"><input readOnly value="2.00" /><select><option>per kilometer</option></select></span>
        </label>
        <label className="ow-book-field">Duration Rate
          <span className="ow-res-rate"><input readOnly value="0.50" /><select><option>per minute</option></select></span>
        </label>
        <Field label="Rate Per Additional Passenger" value="0.00" />
        <Field label="Waiting Rate (per minute)" value="0.50" />
        <Field label="Waiting Time Grace Period (minutes)" value="5" />
        <Field label="Tax (%)" value="5" />
        <Field label="Default Tip (%)" value="0" />
        <label className="ow-book-field">Payment Method<select><option>External</option></select></label>
      </div>
    </>
  )
}

function TripDetails() {
  return (
    <div>
      <h3>
        <svg aria-hidden="true" width="10" height="14" viewBox="0 0 10 14" fill="currentColor">
          <path fillRule="evenodd" d="M5 14C4 12 0 7.5 0 5a5 5 0 0 1 10 0c0 2.5-4 7-5 9Zm0-11a2 2 0 1 0 0 4 2 2 0 0 0 0-4Z" />
        </svg>
        Ride Details
      </h3>
      <div className="ow-book-datetime">
        <Field label="Pickup Date/Time *" value="December 25, 2026" />
        <Clock hour="10" minute="00" period="AM" />
      </div>
      <label className="ow-book-field">Timezone<select><option>Mountain Time (MST)</option></select></label>
      <Field label="Pickup Location *" value="Northview Centre, 12 Cedar Avenue" />
      <Field label="Destination" value="Westlake Clinic, 80 Birch Street" />
      <RouteMap />
      <Field label="External Trip Id" />
      <Pricing />
    </div>
  )
}

export function Reservation({ onClose }: { onClose: () => void }) {
  return (
    <>
      <header className="ow-book-head">
        <h2>Reservation RES-OW1001</h2>
        <button type="button" aria-label="Close reservation" onClick={onClose}>×</button>
      </header>
      <div className="ow-book-scroll">
        <fieldset disabled className="ow-book-grid ow-res-grid">
          <PassengerAndDriver />
          <TripDetails />
        </fieldset>
      </div>
      <footer className="ow-res-foot">
        <select disabled aria-label="Reservation status"><option>Scheduled</option></select>
        <button type="button" onClick={onClose}>Close</button>
        <button type="button" disabled><span aria-hidden="true">✔︎</span> Update</button>
        <button type="button" disabled>Actions <span aria-hidden="true">▴</span></button>
      </footer>
    </>
  )
}
