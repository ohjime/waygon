# Waygon Dispatch

Run `make server` and open [Dispatch](http://127.0.0.1:8190/). Use `dispatch` at the local Keycloak page. The private local password is in `~/.local/share/waygon/local/dispatch.txt`. For live editing run `make dispatch run=dev` and use [Vite](http://127.0.0.1:5173/). Use the exact loopback host for cookies and callbacks.

[App](src/app/README.md) confirms the session with Go and renders the [Rides board](src/features/rides/README.md) for **Dispatcher Admin**. Use **New Booking** on the left to save a guest ride. Select a table row to open its Reservation on the right. A change made by Driver appears after the next live refresh. **Log out** ends the web session. The [API playground](src/examples/README.md) is available locally at `/#/examples` after login. Production has no playground route or example endpoints.

## Changing this app

- [main.tsx](src/main.tsx) mounts App. [bootstrap.ts](src/app/bootstrap.ts) builds the browser repositories.
- [Core](src/core/) holds the browser client, providers, models and repositories. Keycloak handles all password entry.
- A feature owns its views. Give it callbacks for operations involving another feature. Avoid importing sibling features or Driver code.
- [Generated types](src/core/generated/examples.d.ts) come from the Go schema. Follow the [generation rules](../AGENTS.md) whenever changing the contract.

Run `make test-dispatch` and `make check`. Use `make preview` for desktop and narrow screenshots in `output/png/`. Its browser supplies fictional rides, directory records, pricing and billing data. Normal sign-in opens the database-backed board. The production image uses the same source and omits the local example client.

## Operations

- Start with **Rides**. Check the service, pickup time, any additional stops and quoted price before saving. Assign a driver or leave the trip available for a claim. Open a reservation to inspect the timeline, driver messages, dispatch notices and billing actions.
- On phones the left rail starts collapsed. Select a group to open its pages and select a page to keep the group open. Press outside the menu or Escape to dismiss. The Apps and profile menus are placeholders apart from Log out.
- **Uploads** opens a file picker in a short dialog, previews the CSV before confirmation and lists incoming customer and concierge requests. **Customers**, **Accounts**, **Vehicles** and **Drivers** have separate lists. **Settings** contains administrator and dispatcher permissions, company details, integrations, banking and notification rules.
- [Directory lists](src/features/directory/DirectoryList.tsx) use labelled contact rows for customers and accounts and a photo column for drivers and vehicles. Fleet records do not have photos yet, so these rows show generic icons. Filters apply to both the rows and the full CSV. A dispatcher's existing customer form allows notes and, if configured, adding a card through hosted checkout. Administrators manage saved cards. Go enforces the same permissions.
- Select **Add** or open a record in a directory or staff list to bring in the drawer from the right. Billing records and custom rates open on that side too. Scroll the fields while keeping the title and actions in view. Escape, Cancel and clicks on the shaded background all check for unsaved changes. Short confirmations open over the drawer.
- The short **Service Level** and **Rate Group** naming forms and the rate CSV upload open in small dialogs above the catalog.
- **Pricing** covers service levels, one-way rate groups, zones and coupons. See the [operator workflow](../../OPERATIONS.md) for pricing priority, optional features and safe checks.
- **Map** shows shared driver positions. Each 20 × 39 px car has a 44 × 44 px target on both maps. Green cars are available and orange cars are busy. Gray means the last recorded position with its timestamp. Select a vehicle or roster entry to open the same right-hand driver sheet with **Public Profile** and **Details**. A dispatcher can inspect a driver and an administrator can edit the profile. Suspended drivers disappear.
- Google Maps is the default for Dispatch. A saved reservation loads a map immediately. New Booking calculates directions when all locations are linked. **Preview driving route**, **Get Quote** and **Book Ride** share that estimate. Routes follow the stop order and exclude traffic. An administrator can select the Edmonton development index built by `make map-index` in **Settings → Integrations**. A failed map request offers a retry. Manual entry remains available.
- **Billing** records settlement, invoices and disputes. **Reports** retains generated results for later review. Use synthetic records and disabled channels during local checks.
