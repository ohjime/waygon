# Rides · Visual prototype

Sign in to the [local dispatcher](http://127.0.0.1:8190/#/rides/all). From Home, **Open rides preview** opens the same screen. The nine dots in the fleet bar return to Home and the API playground. This last shortcut belongs to Open Wagon. The sidebar entries remain inert.

## Check three states

1. **Rides → All.** Scroll down to append another batch of fictional rows. The column headers stay visible. Scroll horizontally to see the remaining columns. The floating message button stays at bottom right.
2. **New Booking.** Press the green plus to slide the blank booking form in from the left. Scroll the fields while the footer stays fixed. Dismiss with ×, Cancel, Escape or the shaded background.
3. **Reservation.** Click anywhere on a row or use the reservation button from the keyboard. The row highlights. The drawer slides in from the right and always shows the same sample trip. Close it to return to the same position.

[App](../../app/App.tsx) handles the signed-in route. [Rides](Rides.tsx) owns the list and which drawer is open. [MockTable](MockTable.tsx) uses local fixtures and an intersection observer. There is no ride service, network request, live map or deployment dependency for the preview. The separate API playground still talks to Go.

## Control inventory

A visible arrow, icon or selected tab describes a control's intended purpose. Fields are disabled. There are no working form submissions, notifications, price calculations, assignments, status updates or payment controls.

| Surface | Control shown | Visual detail |
| --- | --- | --- |
| Shell | App bar and fleet bar | Announcement with action and dismiss glyph, app grid and identity caret |
| Navigation | Expanded Rides group and sibling sections | Icons, indented entries, active All state, bottom Collapse control |
| Toolbar | Search, status, date, Filters, Customize | Joined magnifier button, status caret, calendar, funnel and sliders |
| Table | Reservation, Date, Time, Pick-Up, Drop-Off, Passengers, Driver, Farm Status, Service, Account, Payment, Status | Dense green rows, clipped addresses, horizontal overflow, selected row. Timezone was hidden in the reference. |
| [New Booking](Booking.tsx) | Passenger | Existing-customer search selector, phone flag with country caret, extension, name, external ID and optional email |
| Ride Details | Pickup date, time and locations | Prefilled date field, separate hour and minute steppers, AM/PM segment, two address search boxes and external trip ID |
| Service Details | In-House and Farm-Out | Underlined active tab, service selector, passenger count, coupon, customer notes, highlighted internal notes, override checkbox and help icon |
| Assignment and payment | Driver search and payment method | Search icon, dropdown indicators, driver notes and External selected |
| Booking footer | Cancel, Quote, refresh, Book Ride and secondary choices | Icon buttons and a split booking action with its own caret |
| [Reservation](Reservation.tsx) | Passenger, ride, service, driver, pricing and payment | Link styling, time zone select, illustrated route, fixed sample text, Offered and Confirmed radios, collapsed log, rate units, tax and tip |
| Reservation footer | Status, Close, Update and Actions | Status dropdown, confirmation glyph and menu indicator. Only Close is active here. |

## Reference and verification

- **Observed (C)** · The local 1316 × 915 recording supplied the shell, search bar, ride columns, bottom-right message button and blank booking form. The sidebar is about 175 px wide. The first data row begins near y=143. The booking drawer is about 855 px wide with a 42 px footer. The earlier read-only audit supplied the existing reservation field list. No production HTML or private records are included.
- **Inferred (I)** · The precise arrangement of the existing reservation fields, map illustration, fonts and icons. The compressed recording is insufficient to verify original CSS or an exact pixel match.
- **Unknown (U)** · The live ride list's page size, fetch timing and behavior at the last row. No live ride was opened during this pass.
- **Open Wagon prototype** · New Booking opens from the left and Reservation opens from the right. Both show Passenger only because this fleet does not use booking agents. The table starts with 40 local rows and adds 40 as the end approaches, up to 200. All other visible navigation and controls are illustrative. No production data or vendor credentials are needed.

Run `make test-dispatcher` for boundaries and types, then `make check` for the [Chrome checks](../../../../../test/auth/browser.mjs). They verify the drawer position, fixed footer, inactive fields, row loading, narrow viewport and absence of data requests during preview interactions. Chrome may reload the page icon when the URL fragment changes.
