# Dispatch rides

Open [local Dispatch](http://127.0.0.1:8190/) and sign in as **Dispatcher Admin**. A normal sign-in reads the fleet database. Use fictional passengers locally.

## The three views

| View | What to try | Result |
| --- | --- | --- |
| [Rides](Rides.tsx) | Search by reservation, passenger, phone, pickup, destination, external trip ID or driver. Filter by status, pickup date, driver or billing. | The [table](RideTable.tsx) loads 40 rows at a time, ordered by pickup and ID. **All** excludes cancellations. **Canceled** and **Void** find them. |
| [New Booking](Booking.tsx) | Press the green plus. Enter a guest or type at least three characters to copy an earlier contact. Choose a driver or leave the ride open. | **Book Ride** waits for the saved ID. A receipt link opens that reservation even if it falls outside the filters. Email is optional. A phone match never links an account. |
| [Reservation](Reservation.tsx) | Open a row with a click or its keyboard-accessible button. Expand **Customer** or **Notification Logs**. | The right drawer reads that reservation. A scheduled ride can be edited, reassigned or returned to Available. **Update** uses its current version. Driver progress and receipt changes arrive while the drawer stays open. |

Rows change color with the trip. Unassigned is peach, assigned is green, en route is blue, arrived is yellow, in progress is purple, completed is gray and canceled is pink. The **Status** column shows the label. **Customize** changes visible columns for this view.

On small screens the sidebar starts collapsed. Use **Expand** at the bottom for labels and submenus. The table scrolls horizontally and drawers fill the screen. Select the online count for the driver roster or the signed-in dispatcher's name for **Log out**.

## Working with changes

- [Fields](Fields.tsx) use Edmonton pickup times. **Internal Notes** stay in Dispatch. The assigned driver sees the customer and driver notes. Phone extension, email and destination are optional.
- With Google enabled, type at least three characters in **Pickup Location**, **Destination** or any stop. Choose a result with a tap or the arrow keys and Enter. Selecting a street address completes the address for this trip. With a business or landmark, type the label you want the driver to read and select the place to link its ID. The Google result list stays in memory for that search. Editing the address clears the link and previous route.
- If map settings fail to load, **Retry map settings** checks again without discarding the draft. Local search remains available. If a search fails or takes more than ten seconds, **Retry search** repeats it with the same text.
- **Preview driving route** uses linked places or local pins in order. It shows a Google map, distance and travel time without traffic. It leaves fare inputs unchanged. **Use local map** switches to Edmonton streets and civic addresses. After placing each pin, **Use estimate** copies local distance and duration into the booking. Manual entry works without either map.
- [Pricing](Pricing.tsx) lets staff override flat and custom rates. **Quote** previews the charge without collecting payment. Review the selected service, stops, distance, time, coupon and any adjustments before closing billing.
- **Cancel ride** asks for confirmation and explains who will see it. Closing the confirmation keeps the ride. Cancellation is available until the passenger trip starts. A canceled ride has void billing. A completed ride stays open for External close.
- A pending clock beside a driver means an app receipt is missing. An open circle means the driver is offline. A fleet warning links to **Awaiting receipt** when a delivery is overdue. A receipt confirms the app loaded the change. It says nothing about whether a person read it.
- Close a drawer with its close button, Escape or the shaded background. A changed form asks before discarding. A new version disables a stale update until **Reload reservation**. After a lost response, retry the original operation. [Save handling](useSave.ts) preserves the request ID and separates retries for updates and cancellations. Browser reload, sign-out and session expiry clear in-memory drafts.
- [Live reads](../../core/ui/useLiveRead.ts) reconcile the current view after changes, reconnect and foreground return. [The board](useBoard.ts) also checks every 20 seconds for changes caused by time alone. A temporary outage shows a retry action.

The [operations pages](../../../README.md#operations) cover the directory, driver messages, service catalogue, CSV imports, billing and reports. The [local playground](http://127.0.0.1:8190/#/examples) is separate.

## Reference and checks

**Observed (C)** · The approved 1316 × 915 reference showed the table, left navigation, search bar, floating message button and blank booking form. The earlier read-only notes supplied the reservation field inventory. An older [reservation screenshot](https://help.evertransit.com/en/articles/1071564-how-can-i-see-who-made-changes-to-a-ride-check-details-of-a-job) shows details on the right. A [training frame](https://www.youtube.com/watch?v=DC6MAIu5zmY&t=115s) shows a 200 px rail on a 1,920 px desktop.

**Inferred (I)** · The rail uses 13 px Roboto. Its row positions and letter heights match the first three menu items in the training frame. The original font declaration is unverified.

**Unknown (U)** · The vendor's paging strategy and internal storage remain unverified.

**Waygon implementation** · [App](../../app/App.tsx) supplies the repository and sign-out callbacks. Shared view controls stay in this feature. [Chrome checks](../../../../../test/auth/rides.mjs) verify 25 px rows, 855 px drawers at 1316 px, a 42 px booking footer, narrow layouts, real submissions and error handling. Use `make preview` to capture only synthetic data. See [the end-to-end workflow](../../../../../docs/plan/gemini/05-ride-workflow.md).
