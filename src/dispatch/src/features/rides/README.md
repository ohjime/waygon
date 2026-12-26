# Dispatch rides

Open [local Dispatch](http://127.0.0.1:8190/) and sign in as **Dispatcher Admin**. A normal sign-in reads the fleet database. Use fictional passengers locally.

## The three views

| View | What to try | Result |
| --- | --- | --- |
| [Rides](Rides.tsx) | Search by reservation, passenger, phone, pickup, destination, external trip ID or driver. Filter by status, pickup date, driver or billing. | The [table](RideTable.tsx) loads 40 rows at a time, ordered by pickup and ID. **All** excludes cancellations. **Canceled** and **Void** find them. |
| [New Booking](Booking.tsx) | Press the green plus. Enter a guest or type at least three characters to copy an earlier contact. Choose a driver or leave the ride open. | **Book Ride** waits for the saved ID. A receipt link opens that reservation even if it falls outside the filters. Email is optional. A phone match never links an account. |
| [Reservation](Reservation.tsx) | Open a row with a click or its keyboard-accessible button. Expand **Customer** or **Notification Logs**. | The right drawer reads that reservation. A scheduled ride can be edited, reassigned or returned to Available. **Update** uses its current version. Driver progress and receipt changes arrive while the drawer stays open. |

The original dense green rows, sticky header, blue rail, two sliding drawers and fixed footers are preserved. On small screens the table scrolls horizontally and the drawer fills the screen. **Customize** changes visible columns for this view. **Drivers** opens the roster with online status and any recent shared location. **Log out** is in the top bar.

## Working with changes

- [Fields](Fields.tsx) use Edmonton pickup times. **Internal Notes** stay in Dispatch. The assigned driver sees the customer and driver notes. Phone extension, email and destination are optional.
- [Pricing](Pricing.tsx) provides flat and custom overrides. **Quote** uses entered distance and minutes for a custom estimate. It includes tax and tip, omits waiting and discounts and never charges anyone. Without an override the rates are examples. A coupon is a reference only. The route graphic is an illustration.
- **Cancel ride** asks for confirmation and explains who will see it. Closing the confirmation keeps the ride. Cancellation is available until the passenger trip starts. A canceled ride has void billing. A completed ride stays open for External close.
- A pending clock beside a driver means an app receipt is missing. An open circle means the driver is offline. A fleet warning links to **Awaiting receipt** when a delivery is overdue. A receipt confirms the app loaded the change. It says nothing about whether a person read it.
- Close a drawer with its close button, Escape or the shaded background. A changed form asks before discarding. A new version disables a stale update until **Reload reservation**. After a lost response, retry the original operation. [Save handling](useSave.ts) preserves the request ID and separates retries for updates and cancellations. Browser reload, sign-out and session expiry clear in-memory drafts.
- [Live reads](../../core/ui/useLiveRead.ts) reconcile the current view after changes, reconnect and foreground return. [The board](useBoard.ts) also checks every 20 seconds for changes caused by time alone. A temporary outage shows a retry action.

The other navigation sections, messaging, uploads, recovery, affiliate dispatch and service catalog remain inactive. The [local playground](http://127.0.0.1:8190/#/examples) is separate.

## Reference and checks

**Observed (C)** · The approved 1316 × 915 reference showed the table, left navigation, search bar, floating message button and blank booking form. The earlier read-only notes supplied the reservation field inventory.

**Inferred (I)** · Exact typography and the original arrangement of the reservation fields were reconstructed from the reference.

**Unknown (U)** · The vendor's paging strategy and internal storage remain unverified.

**Waygon implementation** · [App](../../app/App.tsx) supplies the repository and sign-out callbacks. Shared view controls stay in this feature. [Chrome checks](../../../../../test/auth/rides.mjs) verify 26.25 px rows, 855 px desktop drawers, a 42 px booking footer, narrow layouts, real submissions and error handling. Use `make preview` to capture only synthetic data. See [the end-to-end workflow](../../../../../docs/plan/gemini/05-ride-workflow.md).
