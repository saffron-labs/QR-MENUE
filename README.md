# Saffron Labs restaurant system (first customer: Chackos)

QR table ordering, a counter POS with GST invoices and UPI, kitchen and attendant screens, an owner dashboard with
reports, and self-serve signup for new restaurants.

Stack: Next.js 16 (App Router) · Supabase (Postgres) · Tailwind 4.

## Run it

1. Create a Supabase project and run `supabase/seed.sql` and every file in `supabase/migrations/` in number order (seed after 0001).
2. `cp .env.example .env.local` and set `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` (public values only; no secret key is needed).
3. `npm install && npm run dev`
4. Open `/r/chackos/t/<table token>`. Tokens are in the `dining_tables` table; print them as QR codes.

## How it works

- QR → `/r/{restaurant-slug}/t/{table-token}`. The token is random and identifies the table, so guests cannot guess other tables. Set `is_active = false` to invalidate a QR.
- The browser sends only item ids, option ids and quantities to the `place_order` database function, which prices the order from database prices, validates choices and adds GST. Orders, tables and counters have no public access; the public key can only read the menu and call three functions (`get_table`, `place_order`, `get_order`).
- The status screen polls `get_order` every 5 s.
- Money is stored as integer paise.

## Scripts

- `npm test` pricing unit tests · `npm run test:db` SQL tests on an in-memory Postgres (PGlite, no Supabase needed) · `npm run lint` · `npm run build`
- `npm run seed:generate` rebuilds `supabase/seed.sql` from `scripts/chackos-menu.source.json`

## Known gaps

- Zomato/Swiggy orders are entered by hand at the counter until we have partner API access (see "Delivery apps").
- UPI payments are confirmed by the cashier (QR for the exact amount, then "Record"); there is no gateway auto-confirm yet.
- Printing uses the browser print dialog. For silent printing, run Chrome on the counter/kitchen PC with `--kiosk-printing`
  and set the thermal printer as default.
- Offline: the counter and captain screens queue new orders on the device and resend them (same id, never twice).
  Bills, payments and the kitchen board still need a connection.
- Staff sign in with PINs, not accounts; there is no email login or password reset.


## Staff screens (kitchen + attendant)

- Kitchen board: `/r/<slug>/kitchen`  (e.g. `/r/chackos/kitchen`)
- Attendant: `/r/<slug>/staff`

Each role has its own PIN, stored hashed in `staff_pins` and checked inside SECURITY DEFINER functions
(`supabase/migrations/0003_staff.sql`); the web app still only holds the public key. Wrong PINs are rate limited
(8 tries / 5 minutes). Set or change a PIN from the Supabase SQL editor:

```sql
select staff_set_pin('chackos', 'kitchen',   '123456');
select staff_set_pin('chackos', 'attendant', '654321');
```

Kitchen: New → Cooking → Ready, with undo, order notes, age warnings, optional new-order sound, and a sold-out switch.
Attendant: tables overview, ready-to-serve queue, mark served, cancel (with confirm), recent history. Boards poll every 3 s.

### Admin dashboard

`/r/<slug>/admin`, PIN-gated (role `admin`). Tabs: Overview (sales, GST, hourly and top dishes), Orders (history), Menu (edit, add, delete, availability), Tables & QR (print sheet, new tables, replace a QR) and Settings (change kitchen, attendant and admin PINs). Set the first admin PIN with `select staff_set_pin('<slug>','admin','<pin>')` in the SQL editor.

## Counter POS (migrations 0008-0009)

Every bill is a **check** (`table_sessions`): a dine-in table, takeaway, phone/own delivery, or a Zomato/Swiggy order.
QR guests and staff orders on the same table share one check.

| Screen | URL | Who |
|---|---|---|
| Counter (POS) | `/r/<slug>/pos` | cashier, manager, owner, or the shared `cashier` PIN |
| Attendant | `/r/<slug>/staff` | captains take orders at tables (+ Take order), serve, close |
| Kitchen | `/r/<slug>/kitchen` | auto-print KOTs on the kitchen device (toggle) |
| Admin | `/r/<slug>/admin` | owner/manager: reports, staff, billing, suppliers, customers, delivery apps |
| Signup | `/signup` | new restaurants, needs the signup code |
| Platform | `/platform` | Saffron Labs: all restaurants, plans, trials, pause, chain groups |

What the counter does: new orders of any type with dish options and notes; bill with removals (stock goes back) or
free items, discounts (percent, amount, loyalty points; >20% needs a manager; reason required), service charge
(dine-in, can be removed), per-dish GST split into CGST/SGST, round-off; payments by UPI (QR for the exact amount),
cash (change shown), card, split across methods; settle gives a GST invoice number `PREFIX/26-27/00001` per financial
year; move/merge tables; bookings and waitlist; day close with cash drawer (opening cash, cash in/out, count) and a
printable day report. Guests see the same bill on their phone and can pay by UPI and tap "I've paid".

Staff: owners add people with personal PINs and roles in Admin → Staff. Shared screen PINs keep working.
Removals, discounts, refunds, cash out, walk-outs and settlements are written to `audit_log` with the person's name.

Reports (Admin → Reports) come from settled invoice snapshots: sales by day, GST by rate, invoices, payments,
channels, items, exceptions, day closes, all exportable as CSV.

### Go-live checklist

1. Apply `0008_pos_core.sql` then `0009_pos_ops.sql` (they only add; existing QR ordering keeps working). Test on a
   Supabase branch or copy first if you can.
2. Owner: Admin → Staff → add yourself as owner with a personal PIN, then everyone else.
3. Admin → Billing: GSTIN, FSSAI, UPI ID, service charge, invoice prefix, loyalty, receipt width.
4. Counter PC: open `/r/<slug>/pos`, Printing → turn on KOT/invoice printing.
5. For new restaurants: `select platform_set_secrets('<signup code>', '<platform PIN>');` once in the SQL editor.

### Delivery apps

Webhook: `POST /api/integrations/<zomato|swiggy|other>/<slug>` with header `x-integration-key` (from Admin →
Delivery apps). Body (`src/lib/integrations`):

```json
{ "externalId": "Z-12345", "kind": "delivery", "customerName": "Ravi", "customerPhone": "98xxxxxx10",
  "items": [{ "name": "Chicken Dum Biryani", "qty": 2 }], "prepaid": { "amountPaise": 31500, "reference": "ZPAY-1" } }
```

Items match by our `itemId` or exact dish name. Repeated `externalId`s are ignored. Real Zomato/Swiggy payloads need
an adapter in `src/lib/integrations` written from their partner documentation.
