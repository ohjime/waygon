# Import a trip CSV over SSH

Use [bin/import-trips](../bin/import-trips) with the Waygon release that includes this command and its database migration. It runs in a one-off container using the application database role. There is no browser step. One invocation handles one UTF-8 CSV, including quoted commas and multiline fields.

## From the computer with the export

Set `file` to the actual filename. Keep the file outside the checkout. Preview sends it through the `waygon` SSH connection and reads the fleet in a read-only transaction. The remote command receives the stream and its checksum. It keeps no CSV copy.

```sh
cd ~/apps/waygon
file="$HOME/Downloads/rides.csv"
bin/import-trips --ssh "$file"
```

Check the new trip, rider, driver and account counts, skipped duplicates and currency units. **Amounts default to CAD dollars.** For a file in integer cents, include `--cents` on both commands. The same input of `1250` means $1,250.00 by default or $12.50 with `--cents`.

After checking the preview, commit the file with the same options and `--apply`.

```sh
bin/import-trips --ssh --apply "$file"
```

For a historical export with upcoming work, use the same options for preview and apply.

```sh
bin/import-trips --ssh --legacy --live-upcoming "$file"
bin/import-trips --ssh --legacy --live-upcoming --apply "$file"
```

Open trips need an explicit policy before applying. The default preview reports counts without enabling work.

| Option | Driver access |
| --- | --- |
| `--live-upcoming` | Make only scheduled pickups after the import begins available to drivers. If a pickup passes before commit, the whole file rolls back for a fresh preview. |
| `--hold-open` | Keep all open records in Dispatch only. |
| `--include-open` | Allow all scheduled and active work, including overdue pickups. |

Live trips follow the usual assignment, claim and visibility rules. A zero total stays zero. Unpaid completed trips always remain open for Dispatch review. Held trips have a “Dispatch only” source label, stay off driver work lists and cannot be claimed. Repeating an import cannot change an existing trip’s visibility.

## From a server terminal

If the file is already on the server, use a private path outside the repository. The command without `--ssh` uses the database configured in **that checkout**. On a developer machine this targets the local fleet.

```sh
ssh waygon
cd /opt/waygon-production
file="$HOME/private/rides.csv"
bin/import-trips "$file"
bin/import-trips --apply "$file"
```

Refresh Dispatch after a successful commit. Running the preview again should show zero new trips for the same file.

## What the importer creates

| CSV data | Waygon behavior |
| --- | --- |
| `ride_id`, `ride_external_id` | The source ride ID identifies retries. Waygon assigns a reservation number. The searchable external trip ID uses the separate external ID when present, otherwise the source ID. |
| `customer_name`, `customer_phone`, `customer_email` | Reuse a customer by normalized phone or case-insensitive email. A shared email with conflicting phone numbers stops the file. Create an unregistered customer when missing. If the customer fields are all empty, try the passenger name and phone custom fields. |
| `driver_identifier`, `driver_name`, `driver_phone`, `driver_email` | Match the driver reference or contact details. New drivers get pending fleet profiles and offline roster entries. They receive no login, credentials or invitation. Later provisioning with the pending username keeps the driver's trip history. |
| `account_id`, `account_name` | Match by reference or account name. Create a missing account with the usual Invoice settlement option. The service can have a rate for this payer. A blank account leaves the trip retail. The payer belongs to that trip. Existing rates, profiles and permanent customer memberships stay unchanged. |
| `ride_pickupDate`, other ride dates | Timestamps with an offset preserve the instant. A time without an offset uses America/Edmonton. Use ISO dates or month/day/year with a time. For a repeated hour supply an explicit offset. Source booking, acceptance, arrival, start and end times populate history when available. |
| `ride_startAddr`, `ride_endAddr` | Dispatch shows the exported names and addresses. Assigned drivers receive the same labels on eligible trips. |
| `ride_start_coordinate`, `ride_end_coordinate` | Optional fleet-owned JSON pairs in [latitude, longitude] order set the pickup and destination pins directly. The importer makes no Google requests and needs no place IDs. Blank values, `null`, `[]` and `[0,0]` leave the address unpinned. Malformed and out-of-range pairs stop the file. An unnamed endpoint with a valid destination point reads **Destination**. |
| `ride_duration_minutes`, `ride_waiting_time_minutes`, `ride_kilometers` | Store the original decimal measurements. Waygon displays whole minutes and stores distance in whole metres, rounded to the nearest unit. |
| `ride_transaction_total` and components | The total is the fixed fare. Preserve the supplied subtotal, discount, tax, tip, tolls, waiting and other surcharge amounts separately. Current service fees and special account rates do not apply. |
| `ride_status` | Completed trips, `Paid` and `Payment Complete` enter closed history. Only specific payment evidence creates a settlement. Canceled trips and no-shows are void. `Unpaid` requires a driver and an end time. Unknown states stop the import. |

### Missing destination pins

The reservation and assigned Driver map mark a local address match as approximate. When the Edmonton civic and venue indexes cannot place an imported destination, Waygon can use the same rider's imported pickup at that exact full address. It checks up to 32 recent selections. At least three quarters must agree within 75 metres. An ambiguous result stays unpinned. These hints never become booking coordinates, zone selections or payment data. Neither the importer nor the trip table sends addresses to a geocoder.

## Legacy exports

`--legacy` handles specific historical exceptions. Review the counts in the preview.

- Match a named rider by normalized name and phone. Use the name with email when the phone is missing. Keep distinct names separate on shared family and facility numbers. Each secondary unregistered profile may reuse only that imported number. Ordinary phone uniqueness still applies.
- Match drivers by full name and phone or corroborating email when historical driver numbers have been reused. Keep each source driver identifier with the trip. A closed historical trip with no driver details stays unassigned. A started ride or an unpaid completed ride still needs a driver.
- Match corporate payers by source ID. If two IDs share a name, add a number to distinguish their directory names. Every fare keeps the original account name.
- Interpret offset-free export dates such as `Nov 2, 2025 1:15 AM` in Edmonton. Retain exceptional clock labels in the private import record. A repeated hour uses its first occurrence. A nonexistent spring time cannot be a pickup. For other events in that clock gap, retain the label without making up an instant.
- Preserve historical durations up to a year, including the exact supplied minutes. A blank duration stays blank in the source record. The booking displays zero when no duration is available. The reservation displays up to 1,500 characters of driver notes, with longer originals retained privately. Separate passenger name and phone fields are preserved with the trip.

When later trips in the same file supply a missing email or phone, the importer can fill it in for a newly created rider or driver. Existing profiles stay unchanged. Each reservation retains the rider details from its own row.

The importer keeps the exported pickup, destination, service name, passenger count, booking agent, booker and driver and dispatcher notes. It does not replay chat, store bank or payment identifiers, redeem coupons, queue messages, issue invoices, calculate historical commissions or collect money.

## Pricing imported services

A new import creates a missing service using `service_type`, or **Imported trip** for an empty value. A transaction total describes one ride and cannot establish a rate schedule. Each new service starts at **CAD $25 flat**, available to Dispatch only. It defaults to External and permits Invoice for an eligible account. Review capacity, equipment and rates in **Pricing → Service Levels** before relying on a quote.

Personal bookings use the service rate. An active payer with no applicable rate gets a service and account rate group initialized from that service. Existing rates, linked groups and invoice permissions take precedence. **Get Quote** on a fixed import uses today's catalogue for comparison. The reservation and any billing entry retain the original charges.

To preview missing services and rate groups for earlier imports, use the existing ride data. This command takes no file and leaves reservations and accounts unchanged.

```sh
bin/import-trips --ssh --pricing-only
```

Review the counts and add `--apply` to create the missing rules. Rerunning the preview should show zero new rules. Omit `--ssh` to work against the local release.

## Payments and weekly revenue

**Billing → Settled** gets one separate entry for a closed, completed import marked `Paid` or `Payment Complete` with a positive CAD total and no conflicting evidence. This includes Account and Invoice payments under the fleet's reconciliation policy. A payment method by itself cannot establish collection. Unknown methods, refunds, credits, unresolved prepayments, conflicts and explicit dispute or invoice references require review. The ledger reference preserves the method, including on older rows without an attached account. Waygon never creates an invoice from the payment label. A bank deposit ID alone establishes neither settlement nor invoice status. The reviewed export layout has transaction and prepayment fields but no explicit settlement timestamp, invoice reference or dispute state. Waygon labels the original payment date unknown. The audit time records when Waygon learned of the payment.

**Reports** totals ledger charges by pickup date. A completed trip still counts as a ride when payment is unknown. The weekly view shows the count and amount of excluded closed import fares separately. `Unpaid` remains open for Dispatch review.

For rides imported before ledger support, preview each original export using its original money units and legacy mode. For a legacy export in dollars, run

```sh
bin/import-trips --ssh --legacy --billing-only "$file"
```

Add `--cents` for integer cent exports. Confirm the totals and eligibility before adding `--apply`. This mode matches the latest receipt, version and saved total. It skips changed, archived, disputed, unconfirmed or already billed rides. Repeating a file cannot create a second ledger entry. The command never contacts a payment processor.

## Coordinates for earlier imports

Ordinary retries leave earlier imports unchanged. The coordinate repair can restore both endpoints or just the missing one, including a missing destination on a ride that already has a pickup. Use the original export and the same currency and legacy options to preview a separate update. For example, for a legacy export in CAD dollars, run

```sh
bin/import-trips --ssh --legacy --coordinates-only "$file"
```

This mode never creates trips or contacts. It matches the original source ID and every previously imported field. It skips unmatched, open, archived or subsequently edited rides and never overwrites an existing map link. Omit the open-trip flags. After reviewing the counts, add `--apply` to record the pins and one audit entry per matching closed or void ride. It leaves fares, times, assignments and notifications alone. A second pass skips those same pins. A matching Edmonton civic address may also provide an approximate display pin. That preview leaves pricing, addresses and saved coordinates unchanged.

## Errors and retries

- The header must include `ride_id`, `ride_startAddr`, `ride_pickupDate`, `ride_duration_minutes`, `ride_transaction_total` and `ride_status`. Column order is flexible. A trip needs a rider identity. A missing total is accepted only for void trips, which then show zero.
- If a person lacks a stronger identifier, the importer can match a unique name. Conflicting matches, unsupported dates, invalid prices, malformed rows and changed copies of an imported ride stop the file. Diagnostics use record numbers and field names. The header is record 1. A quoted multiline field belongs to one record.
- Preview is the default, also spelled `--dry-run`. Apply checks the file checksum and commits all new records together. An interrupted or invalid input rolls back the file. If SSH disconnects after the commit, preview the same file again. Identical trips within and across files are skipped. A retry never overwrites a later Waygon correction.

For an upgrade, use the normal release migration before importing. It keeps existing drivers, permits roster history before first sign-in, narrows the missing-driver exception to closed imports, and preserves the primary customer phone constraint. Back up operational data first and verify the restore in isolation.
