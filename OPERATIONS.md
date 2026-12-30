# Royal Wagon dispatch guide

## Quote a trip before booking

Open **New Booking**, select the pickup and destination from the suggestions, and choose a service. Add up to eight intermediate stops in travel order. Pickup and destination are separate. Distance and driving time appear below the addresses when directions are available. Changing a stop recalculates both. The optional **External Trip ID** is between the pickup date and pickup address. **Get Quote** shows the estimated fare and trip time before you enter a name, phone number or driver. Adjust the service, passenger count or rates and quote again. A quote never books a trip or uses a coupon.

Cancel, ×, Escape and a click outside a filled-in **New Booking** ask whether to discard the draft. This includes copies, returns and bookings opened from a customer or account. **Keep editing** returns to the form. **Discard draft** clears only that draft.

**Book Ride** checks the passenger details and any required service questions. If directions are unavailable you can still book. A rate that needs the missing measurements shows **Fare pending**. Open the ride, retry directions and choose **Review estimate → Save fare to trip**. After changing the stops, choose **Update** to use the new estimate. If directions remain unavailable, Dispatch must provide a reviewed subtotal and a reason before closing the fare.

## Assign a trip

Use the green plus, select the passenger or enter a guest, and choose a service. Confirm the pickup time in Edmonton, pickup, stops, destination and fare. The passenger search accepts a formatted phone number. If several people share it, select the right person. Use **Pick A Driver** to search by driver or vehicle, then tap the driver or use the arrow keys and Enter. A pending clock means that Dispatch is waiting for the Driver app to acknowledge the change. An offline driver can still have assigned rides.

To assign a vehicle, select a driver on the map or in **Drivers**. In **Public Profile → Vehicle**, select an active vehicle and save. **Add a vehicle** links another one without switching the current selection. You can also set the assigned driver in **Vehicles**. The first active assignment supplies a vehicle for the driver. End an active shift before changing the vehicle in use.

To limit the fleet to manual assignment, an administrator can disable claims and visibility of unassigned rides in **Settings → Permissions**. This release preserves existing fleet settings. An open ride never triggers automatic assignment.

On a phone, select an icon in the collapsed rail to open its submenu on the right. It stays open after clicking a page. Press outside it or press Escape to close it. **Log out** is the only working action in the account dropdown. Find actual banking and staff settings in the left rail.

## Open a reservation

Enter at least three characters in **Pickup Location**, **Destination** or a stop. Google suggestions start after a 350 ms pause. Choose a suggestion. Matches can appear anywhere in the result. The field fills in the full label and the map uses the selected place ID. Editing the text removes its link until you select another suggestion. Waygon saves the selected street address or the matching public Edmonton name and address. When a location has no reliable match, fill in **Address for the driver** under the selected place. The map pin stays linked. **Book Ride** waits for selected locations to finish loading. If an older trip shows a shortened name, select the place again and review the full address before choosing **Update**. Loading, scrolling and refreshing the table never request places or routes. Use **Driver's Notes** for entrance and pickup instructions. The driver's Google Maps link includes the place ID.

**Update** is gray until you edit the trip. Undo all edits to turn it gray again. Close, ×, Escape and the shaded area open **Unsaved changes** when there are edits. Choose **Go back**, **Discard changes** or **Update**. If a newer version arrived, review it before reapplying your edits.

Dispatchers can correct trip details even after completion or cancellation. An active or completed ride must retain a driver and each completed stop needs an entry. Corrections to closed or void trips leave the fare and billing history intact. Editing a trip does not change the customer's profile.

Select a row in **Rides**. The map opens automatically. **A** marks pickup, **B** marks drop-off and numbers mark intermediate stops. A dot under each tip marks the coordinate. Overlapping pins can turn to keep their labels visible. Opening or reopening a reservation shows points only. It makes no directions request. On an active assigned trip the car is green when scheduled, yellow en route, orange on arrival and coral in progress. Offline cars are gray. Check the location timestamp under the map. A driver update only moves the marker. A missing import pin may have an approximate match in the Edmonton index. For a missing destination, Waygon can also match the same rider’s pickup at that full address. The caption identifies an approximate pin. Otherwise the map tells you which endpoint needs attention. Choose a suggestion or place a pin in **Actions → Pricing & stops**. Selecting a map provider belongs in **Settings → Integrations**. Google Maps is the default. The Edmonton development map requires an explicit selection.

Waygon records planned distance and duration when you book and updates them when you change the pickup, destination or stops. Look under the map for the saved estimate from Edmonton streets. It excludes traffic and can differ from the Google estimate used for a quote. Missing or out-of-area points can leave the estimate unavailable. Correct the locations and save to replace it. Notes and assignments preserve the existing figures.

To see the map without opening a reservation, use **Settings → Integrations → Preview Google Maps**. The sample uses two fixed points in Edmonton and the same [labelled road map](https://developers.google.com/maps/documentation/javascript/maptypes) as a reservation, with a sample route drawn on top. The preview uses the configured Google Maps and Routes quotas. It creates no booking and requires no settings change. Google attribution identifies the live map. City of Edmonton attribution identifies the offline development view.

| Actions | What happens |
| --- | --- |
| **Get Quote** | Check the current price for the draft and compare it with the booked estimate. Explicit fare measurements take priority. The quote and any subsequent update use the same driving estimate until you change the route. The preview leaves the reservation, coupon usage and billing unchanged. |
| **Notifications** | Save or discard edits first. Preview a confirmation for a scheduled trip or a receipt after settlement. Check the recipient, channel, consent and any prior attempt before queueing. Disabled channels cannot send. Expand **Status history** in the notification log to see each attempt. |
| **View Audit Log** | See who changed each version, what fields changed and when. Check driver app receipts separately from provider statuses. |
| **Book a Copy** or **Book Return Trip** | Review a new draft before booking. The return option requires a destination and a service that allows returns. |
| **Delete Ride** | Confirm to cancel an eligible ride and move it to **Archived**. Cancellation fees may apply. **Restore Ride** returns it to **Canceled** and preserves history. To cancel without archiving, choose **Canceled** in the status menu. |

On the **Map** page, select a vehicle or a driver in the list to open **Public Profile** and **Details**. Close the sheet to return to the map. Administrators can edit the profile. Dispatchers have read-only access.

## Build a zone and price a route

1. Go to **Pricing → Zones → Add Zone** and name the area. Choose **Draw New Shape** and place three or more corners on the map. Select the first point again or choose **Done Drawing**. Reopen a shape to move corners. A crossing outline cannot be saved.
2. To add census coverage to the same zone, select **Enter Postal Code**. In Canada, typing `T5J` or `T5J 0N3` selects the entire T5J area. In the US, use a five-digit ZIP code. Review the outline on the map and save. If it is too broad, remove that area and draw the required boundary.
3. Use **Pricing → Rate Groups → New**. Add a rate with a start or end zone. An empty side means anywhere. For a return rate, add a second row with the direction reversed. The CSV upload replaces the group's full set of rates after review. Download the current rates first.
4. Attach the group on **Pricing → Service Levels → Rates**, or select it on a corporate account. A matching account rate takes priority over the service group. An exact pair of zones outranks an open-ended rule. Without a matching group, the existing single-rate rules and service pricing still apply. A manual override or explicit hourly quote can replace the rate. Check the source in the quote before booking.
5. Open **Pricing → Service Levels → Basic**. The **Coverage Zone** map sits beside pricing on a wide screen and below pricing on a narrow screen. Choosing a zone restricts pickups to that area. For a service with zone pricing, choose **More booking options → Set zone pins** in New Booking or **Actions → Pricing & stops → Edit route pins** in a reservation. Choose the stop and click its position on the map. [Google Maps Platform terms](https://cloud.google.com/maps-platform/terms) restrict using Places coordinates for point-in-polygon analysis. Places search and route previews remain available separately.
6. **Coupon Codes** supports percentage or fixed discounts, start and end dates, conditions, total limits and per-customer limits. Dates use the scheduled Edmonton pickup. Saving the same booking again does not use another redemption. A cancellation keeps the original redemption. Guest limits use a normalized phone number.

Zones can contain multiple shapes and postal areas. A pickup on a boundary is included. The eye icon affects map display only. Existing circular zones continue to work. Saved boundaries are held in PostGIS. Dispatch uses [Statistics Canada census forward sortation areas](https://www150.statcan.gc.ca/n1/pub/92-179-g/92-179-g2021001-eng.htm) and [US Census ZIP Code Tabulation Areas](https://www.census.gov/geographies/mapping-files/time-series/geo/cartographic-boundary.2020.html). These approximate delivery areas. See [postal data setup](docker/README.md#postal-boundaries) for the editions and deployment procedure.

## Services and drivers

Review newly imported services under **Pricing → Service Levels**. They start at CAD $25 flat, hidden from public booking requests. The service rate covers personal bookings. Edit the service and account rate group for a particular payer. **Get Quote** compares today's rates with the original imported fare without changing it. See [trip imports](docs/trip-import.md#pricing-imported-services) for older services.

- In **Basic**, configure rates, fees, capacity, custom ride questions, booking windows and return trips. Set hourly pricing only if the service uses it. Reorder services with the handle or the Up and Down keys on the handle.
- In **Vehicles**, choose the allowed types and required equipment. The vehicle needs enough seats and every checked feature. Verify the driver's selected vehicle before assignment. The same requirements apply to claims.
- In **Vehicles** on the main rail, select a vehicle to change its status. End an active shift before taking its vehicle out of service.
- Optional metered fares require Driver pricing permissions. When a service asks for a passenger count and the number differs from the reservation, Dispatch must review the charge. Leave commissions at the agreed fleet settings until the owner settles the policy.
- Drivers can opt in to foreground location sharing. Online cars are green, including busy drivers marked with an orange badge. A dashed outline means the last fix has aged out. An offline driver with a previous position appears in gray. Check the timestamp before relying on it. Suspension clears the pin. The app never requests background location.

## Customers, corporate accounts and requests

Search **Customers**, **Accounts**, **Drivers** or **Vehicles** and select a row to open the details on the right. **Download CSV** uses the filtered results. **Active** and **Deleted** separate current and archived directory entries. The driver status describes account access. Check the Map for shift availability.

On an existing customer, a dispatcher can change **Internal notes** and choose **Save notes**. Identity, contact details, status and registration stay locked. Manage account membership separately through **Accounts**. A dispatcher can enter a new guest on a new trip. On a saved trip the guest's contact details are read-only for dispatchers.

A corporate account is the invoice recipient. A member is a linked customer. A concierge is a contact arranging trips for passengers. The public concierge form records the booker and passenger separately. Dispatch verifies and selects the payer before booking. An organization name on a public request grants no authority to bill an account.

Customers marked as registered have locked identity and contact fields. Only an administrator may mark an existing registration, which requires an email and external reference. This does not provision a new customer login.

**Settings → Integrations** contains independent customer and concierge embeds. Their submissions enter the request queue under Uploads. Public requests use the company's pickup hours and service windows. Staff can book outside those hours. Save a company logo and banner under Company Details. Reports use the configured report time zone.

## Billing, reports and communication

- Review flagged charges in Billing. Select eligible charges for one account and period before issuing an invoice. Open the invoice to review line items, due date, payment reference and payment status. Use monthly presets or a custom range.
- **Reports** shows the last six complete Sunday–Saturday weeks in the report time zone. Revenue uses billed charges by pickup date, including recorded cancellation fees. A completed trip can have a fare without proof of payment. The weekly view lists excluded import fares separately. **Billing → Settled** identifies payments confirmed by the export with unknown original payment dates. New and returning customer counts use linked customers with completed rides. Each week offers separate ride and driver revenue CSVs.
- To choose another period, set **Start** and **End**, select **Ride Summary** or **Driver Summary** and choose **Custom Report (CSV)**. Each generated report is saved. **View Report History** opens the latest 250 snapshots for review or download.
- Select a driver to view **Commissions**, **Ratings** or **Reports**. Commission changes apply to future fare closures. Driver reports export ride history and recorded online sessions. Online tracking starts with this release.
- **Settings → Banking** stores a local institution label, last four digits and reconciliation email. Account changes and transfers belong in the Stripe dashboard. With an enabled connection and appropriate provider permissions, the page also retrieves account requirements and recent payouts. Billing retrieves Stripe disputes separately from local records. Reading these lists cannot settle a trip.
- With payments enabled and the customer's consent, dispatchers can use **Customers → Billing → Add card** for an active customer. [Stripe Checkout setup](https://docs.stripe.com/payments/save-and-reuse?platform=checkout) hosts card entry. Only administrators can see masked summaries or open the [Stripe customer portal](https://docs.stripe.com/api/customer_portal/sessions/create) to manage a default card. Saving a card does not collect a fare.
- Email, SMS, push and payments each have an independent server activation gate. Configuring a policy does not enable a provider. Passenger email confirmation and scheduled reminders require agreement for the booking. Copying a trip clears this consent. Drivers opt in to assignment and reminder emails in My profile. Dispatch receives minimal staff alerts at the selected addresses. No setting automatically removes a driver.
- Keycloak controls sign-in. Existing operators keep their access. The local administrator permission controls user management, fleet settings, banking and saved-card management. Use Settings to create the appropriate pending staff profile before provisioning a matching login.

## How the pieces fit

Dispatch, the request forms and Driver share a versioned Go API. The API is responsible for authorization, quotes, assignment eligibility and billing. PostgreSQL stores one fleet, and PostGIS checks coverage. A booking, fare snapshot, coupon use and pending notifications commit together. The delivery worker checks recipients and consent again before an enabled provider is contacted. Driver acknowledges assignments separately from provider delivery. Saved reports retain the totals calculated when the report ran. Production data, signing keys and provider credentials stay outside the source tree.
