-- POS core: every bill is a "check" (a table_sessions row) - dine-in tables, takeaway, delivery and delivery-app orders.
-- Adds staff entry of orders, per-item GST, discounts, service charge, voids, round-off, invoice numbers, payments,
-- personal staff PINs with an audit log, and table transfer/merge. All money is integer paise.

-- ---------- settings ----------
alter table restaurants
  add column if not exists legal_name text,
  add column if not exists gstin text,
  add column if not exists fssai text,
  add column if not exists upi_vpa text,
  add column if not exists upi_payee text,
  add column if not exists service_charge_bp integer not null default 0 check (service_charge_bp between 0 and 2000),
  add column if not exists round_off boolean not null default true,
  add column if not exists invoice_prefix text not null default 'INV',
  add column if not exists bill_footer text,
  add column if not exists print_width text not null default '80' check (print_width in ('58', '80')),
  add column if not exists loyalty_earn_bp integer not null default 0 check (loyalty_earn_bp between 0 and 2000),
  add column if not exists loyalty_point_paise integer not null default 100 check (loyalty_point_paise between 1 and 10000),
  add column if not exists plan text not null default 'trial' check (plan in ('trial', 'starter', 'pro', 'chain')),
  add column if not exists status text not null default 'active' check (status in ('active', 'suspended')),
  add column if not exists trial_ends_at timestamptz,
  add column if not exists org_id uuid;

alter table menu_items add column if not exists gst_rate_bp integer check (gst_rate_bp between 0 and 2800); -- null = restaurant rate

-- ---------- customers (loyalty lives here; see 0009 for the admin views) ----------
create table if not exists customers (
  id uuid primary key default gen_random_uuid(),
  restaurant_id uuid not null references restaurants(id) on delete cascade,
  phone text not null check (phone ~ '^[0-9]{10}$'),
  name text,
  points integer not null default 0 check (points >= 0),
  visits integer not null default 0,
  spent_paise bigint not null default 0,
  last_visit_at timestamptz,
  created_at timestamptz not null default now(),
  unique (restaurant_id, phone)
);
alter table customers enable row level security;

-- ---------- checks ----------
alter table table_sessions alter column table_id drop not null;
alter table table_sessions
  add column if not exists kind text not null default 'table' check (kind in ('table', 'takeaway', 'delivery', 'online')),
  add column if not exists channel text not null default 'qr' check (channel in ('qr', 'pos', 'phone', 'zomato', 'swiggy', 'other')),
  add column if not exists label text,
  add column if not exists external_ref text,
  add column if not exists customer_name text,
  add column if not exists customer_phone text,
  add column if not exists customer_id uuid references customers(id) on delete set null,
  add column if not exists delivery_address text,
  add column if not exists discount_kind text check (discount_kind in ('percent', 'flat', 'points')),
  add column if not exists discount_value integer check (discount_value >= 0),
  add column if not exists discount_reason text,
  add column if not exists service_charge_bp integer check (service_charge_bp between 0 and 2000),
  add column if not exists service_waived boolean not null default false,
  add column if not exists invoice_no text,
  add column if not exists settled_at timestamptz,
  add column if not exists bill_snapshot jsonb,
  add column if not exists guest_paid_claim text,
  add column if not exists opened_by text,
  add column if not exists closed_by text;
alter table table_sessions drop constraint if exists table_sessions_party_size_check;
alter table table_sessions add constraint table_sessions_party_size_check check (party_size between 1 and 50);
alter table table_sessions drop constraint if exists table_sessions_kind_table;
alter table table_sessions add constraint table_sessions_kind_table check ((kind = 'table') = (table_id is not null));
create unique index if not exists table_sessions_external on table_sessions (restaurant_id, channel, external_ref) where external_ref is not null;
create index if not exists table_sessions_settled on table_sessions (restaurant_id, settled_at) where settled_at is not null;

alter table orders alter column table_id drop not null;
alter table orders
  add column if not exists channel text not null default 'qr',
  add column if not exists ref_label text,
  add column if not exists client_id text,
  add column if not exists kot_printed_at timestamptz,
  add column if not exists placed_by text;
create unique index if not exists orders_client_id on orders (restaurant_id, client_id) where client_id is not null;

alter table order_items
  add column if not exists gst_rate_bp integer,
  add column if not exists voided_at timestamptz,
  add column if not exists void_reason text,
  add column if not exists voided_by text,
  add column if not exists is_comp boolean not null default false;
update order_items i set gst_rate_bp = r.gst_rate_bp from orders o join restaurants r on r.id = o.restaurant_id
 where o.id = i.order_id and i.gst_rate_bp is null;

-- ---------- invoices ----------
create table if not exists invoice_counters (
  restaurant_id uuid not null references restaurants(id) on delete cascade,
  fy text not null,
  last_number integer not null default 0,
  primary key (restaurant_id, fy)
);
alter table invoice_counters enable row level security;

-- Indian financial year (April-March) in Asia/Kolkata, e.g. INV/26-27/00042.
create or replace function next_invoice_no(p_rest uuid) returns text
language plpgsql security definer set search_path = public as $$
declare d date := (now() at time zone 'Asia/Kolkata')::date; y integer; v_fy text; n integer; v_prefix text;
begin
  y := extract(year from d)::int - case when extract(month from d) < 4 then 1 else 0 end;
  v_fy := lpad((y % 100)::text, 2, '0') || '-' || lpad(((y + 1) % 100)::text, 2, '0');
  insert into invoice_counters (restaurant_id, fy, last_number) values (p_rest, v_fy, 1)
  on conflict (restaurant_id, fy) do update set last_number = invoice_counters.last_number + 1 returning last_number into n;
  select invoice_prefix into v_prefix from restaurants where id = p_rest;
  return coalesce(nullif(v_prefix, ''), 'INV') || '/' || v_fy || '/' || lpad(n::text, 5, '0');
end $$;

-- ---------- payments ----------
create table if not exists payments (
  id uuid primary key default gen_random_uuid(),
  restaurant_id uuid not null references restaurants(id) on delete cascade,
  session_id uuid not null references table_sessions(id) on delete cascade,
  method text not null check (method in ('upi', 'cash', 'card', 'online', 'other')),
  amount_paise integer not null check (amount_paise <> 0), -- negative = refund
  reference text,
  staff_name text,
  created_at timestamptz not null default now(),
  voided_at timestamptz,
  void_reason text
);
create index if not exists payments_session on payments (session_id);
create index if not exists payments_rest_time on payments (restaurant_id, created_at);
alter table payments enable row level security;

-- ---------- staff accounts + audit ----------
create table if not exists restaurant_secrets (
  restaurant_id uuid primary key references restaurants(id) on delete cascade,
  pepper bytea not null default gen_random_bytes(32)
);
alter table restaurant_secrets enable row level security;
insert into restaurant_secrets (restaurant_id) select id from restaurants on conflict do nothing;

create table if not exists staff_members (
  id uuid primary key default gen_random_uuid(),
  restaurant_id uuid not null references restaurants(id) on delete cascade,
  name text not null check (length(btrim(name)) between 1 and 40),
  role text not null check (role in ('owner', 'manager', 'cashier', 'captain', 'kitchen')),
  pin_lookup text not null,
  is_active boolean not null default true,
  created_at timestamptz not null default now()
);
create unique index if not exists staff_members_pin on staff_members (restaurant_id, pin_lookup) where is_active;
alter table staff_members enable row level security;

create table if not exists audit_log (
  id bigint generated always as identity primary key,
  restaurant_id uuid not null references restaurants(id) on delete cascade,
  staff_id uuid,
  staff_name text,
  action text not null,
  target text,
  detail jsonb,
  at timestamptz not null default now()
);
create index if not exists audit_log_rest_time on audit_log (restaurant_id, at desc);
alter table audit_log enable row level security;

-- Personal PINs are looked up by keyed hash (HMAC with a per-restaurant secret) so one PIN finds one person.
create or replace function pin_lookup_of(p_rest uuid, p_pin text) returns text
language plpgsql security definer set search_path = public, extensions as $$
declare v_pepper bytea;
begin
  select pepper into v_pepper from restaurant_secrets where restaurant_id = p_rest;
  if v_pepper is null then
    insert into restaurant_secrets (restaurant_id) values (p_rest) on conflict do nothing;
    select pepper into v_pepper from restaurant_secrets where restaurant_id = p_rest;
  end if;
  return encode(hmac(convert_to(coalesce(p_pin, ''), 'UTF8'), v_pepper, 'sha256'), 'hex');
end $$;

-- Screens a person may open. Shared role PINs (staff_pins) still work and act as that role.
create or replace function screen_roles(p_screen text) returns text[]
language sql immutable as $$
  select case p_screen
    when 'kitchen' then array['kitchen', 'manager', 'owner']
    when 'attendant' then array['captain', 'cashier', 'manager', 'owner']
    when 'cashier' then array['cashier', 'manager', 'owner']
    when 'admin' then array['manager', 'owner']
    else array[]::text[] end
$$;

-- What a signed-in person may do. Shared PINs map to their screen name.
create or replace function staff_can(p_chk jsonb, p_action text) returns boolean
language sql immutable as $$
  select case p_action
    when 'order' then p_chk->>'staffRole' in ('captain', 'cashier', 'manager', 'owner', 'attendant', 'admin')
    when 'money' then p_chk->>'staffRole' in ('cashier', 'manager', 'owner', 'admin')
    when 'manage' then p_chk->>'staffRole' in ('manager', 'owner', 'admin')
    when 'owner' then p_chk->>'staffRole' in ('owner', 'admin')
    else false end
$$;

-- Returns {"rest", "staffId", "staffName", "staffRole"} or {"error"}. Wrong PINs are returned, not raised, so attempts commit.
create or replace function staff_check(p_slug text, p_pin text, p_role text) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare v_rest restaurants%rowtype; v_hash text; m staff_members%rowtype; v_member boolean;
begin
  select * into v_rest from restaurants where slug = p_slug;
  if not found then return jsonb_build_object('error', 'Unknown restaurant.'); end if;
  if v_rest.status = 'suspended' then return jsonb_build_object('error', 'This restaurant account is paused. Please contact Saffron Labs.'); end if;
  if (select count(*) from staff_attempts where restaurant_id = v_rest.id and role = p_role and at > now() - interval '5 minutes') >= 8 then
    return jsonb_build_object('error', 'Too many wrong PINs. Try again in a few minutes.');
  end if;
  select * into m from staff_members where restaurant_id = v_rest.id and is_active and pin_lookup = pin_lookup_of(v_rest.id, p_pin);
  v_member := found;
  if v_member and m.role = any (screen_roles(p_role)) then
    delete from staff_attempts where restaurant_id = v_rest.id and role = p_role;
    return jsonb_build_object('rest', v_rest.id, 'staffId', m.id, 'staffName', m.name, 'staffRole', m.role);
  end if;
  if not v_member then
    select pin_hash into v_hash from staff_pins where restaurant_id = v_rest.id and role = p_role;
    if v_hash is not null and crypt(coalesce(p_pin, ''), v_hash) = v_hash then
      delete from staff_attempts where restaurant_id = v_rest.id and role = p_role;
      return jsonb_build_object('rest', v_rest.id, 'staffId', null, 'staffName', initcap(p_role) || ' PIN', 'staffRole', p_role);
    end if;
  end if;
  insert into staff_attempts (restaurant_id, role) values (v_rest.id, p_role);
  return jsonb_build_object('error', case when v_member then 'Your PIN cannot open this screen.' else 'Wrong PIN.' end);
end $$;

create or replace function audit(p_chk jsonb, p_action text, p_target text, p_detail jsonb default null) returns void
language sql security definer set search_path = public as $$
  insert into audit_log (restaurant_id, staff_id, staff_name, action, target, detail)
  values ((p_chk->>'rest')::uuid, nullif(p_chk->>'staffId', '')::uuid, p_chk->>'staffName', p_action, p_target, p_detail);
$$;

-- Opens a screen and checks a permission in one step: {"rest", ...} or {"error"}.
create or replace function staff_gate(p_slug text, p_pin text, p_role text, p_action text) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare v_chk jsonb;
begin
  v_chk := staff_check(p_slug, p_pin, p_role);
  if v_chk ? 'error' then return v_chk; end if;
  if not staff_can(v_chk, p_action) then
    return jsonb_build_object('error', case p_action when 'money' then 'Only a cashier or manager can do that.'
      when 'manage' then 'Only a manager can do that.' when 'owner' then 'Only the owner can do that.' else 'You cannot do that.' end);
  end if;
  return v_chk;
end $$;

-- ---------- pricing (shared by guests, staff and delivery apps) ----------
-- Validates a cart against database prices: {"subtotal", "tax", "lines": [...]}. Raises with a guest-readable message.
create or replace function price_cart(p_rest uuid, p_lines jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_rest restaurants%rowtype; v_line jsonb; v_item menu_items%rowtype; v_qty integer; v_opts uuid[]; v_group record;
  v_sel integer; v_unit integer; v_chosen jsonb; v_note text; v_rate integer;
  v_subtotal integer := 0; v_tax integer := 0; v_lines jsonb := '[]'::jsonb;
begin
  select * into v_rest from restaurants where id = p_rest;
  if p_lines is null or jsonb_typeof(p_lines) <> 'array' or jsonb_array_length(p_lines) not between 1 and 40 then
    raise exception 'Your cart is empty.';
  end if;
  for v_line in select * from jsonb_array_elements(p_lines) loop
    select * into v_item from menu_items where id = (v_line->>'itemId')::uuid and restaurant_id = p_rest;
    if not found then raise exception 'An item in your cart no longer exists.'; end if;
    if not v_item.is_available then raise exception '% is sold out right now.', v_item.name; end if;
    v_qty := (v_line->>'qty')::integer;
    if v_qty is null or v_qty not between 1 and 20 then raise exception 'Invalid quantity for %.', v_item.name; end if;

    v_opts := array(select (jsonb_array_elements_text(coalesce(v_line->'optionIds', '[]'::jsonb)))::uuid);
    if cardinality(v_opts) > 30 or cardinality(v_opts) <> (select count(distinct x) from unnest(v_opts) x) then
      raise exception 'Invalid options for %.', v_item.name;
    end if;
    if (select count(*) from modifier_options o join modifier_groups g on g.id = o.group_id
         where o.id = any (v_opts) and g.menu_item_id = v_item.id) <> cardinality(v_opts) then
      raise exception 'Invalid options for %.', v_item.name;
    end if;

    v_unit := v_item.price_paise;
    v_chosen := '[]'::jsonb;
    for v_group in select * from modifier_groups where menu_item_id = v_item.id loop
      select count(*) into v_sel from modifier_options where group_id = v_group.id and id = any (v_opts);
      if v_sel < v_group.min_select or v_sel > v_group.max_select then
        raise exception 'Please review "%" for %.', v_group.name, v_item.name;
      end if;
      select v_chosen || coalesce(jsonb_agg(jsonb_build_object('group', v_group.name, 'option', o.name, 'priceDeltaPaise', o.price_delta_paise)), '[]'::jsonb),
             v_unit + coalesce(sum(o.price_delta_paise), 0)
        into v_chosen, v_unit
        from modifier_options o where o.group_id = v_group.id and o.id = any (v_opts);
    end loop;

    v_rate := coalesce(v_item.gst_rate_bp, v_rest.gst_rate_bp);
    v_note := nullif(left(btrim(coalesce(v_line->>'notes', '')), 200), '');
    v_subtotal := v_subtotal + v_unit * v_qty;
    v_tax := v_tax + round(v_unit * v_qty * v_rate / 10000.0)::integer;
    v_lines := v_lines || jsonb_build_object('itemId', v_item.id, 'name', v_item.name, 'unit', v_unit, 'qty', v_qty,
                                             'chosen', v_chosen, 'notes', v_note, 'gst', v_rate);
  end loop;
  return jsonb_build_object('subtotal', v_subtotal, 'tax', v_tax, 'lines', v_lines);
end $$;

-- Writes a priced cart as an order. A repeated client_id returns the first order (safe retries from offline devices).
create or replace function insert_order(p_rest uuid, p_table uuid, p_session uuid, p_guest uuid, p_customer text, p_guests integer,
  p_notes text, p_channel text, p_label text, p_priced jsonb, p_client_id text default null, p_placed_by text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_id uuid; v_num integer;
begin
  if (select status from restaurants where id = p_rest) = 'suspended' then
    raise exception 'This restaurant is not taking orders right now.';
  end if;
  if p_client_id is not null then
    select id, order_number into v_id, v_num from orders where restaurant_id = p_rest and client_id = p_client_id;
    if found then return jsonb_build_object('orderId', v_id, 'orderNumber', v_num, 'duplicate', true); end if;
  end if;
  v_num := next_order_number(p_rest);
  insert into orders (restaurant_id, table_id, session_id, guest_id, order_number, customer_name, guest_count, notes,
                      subtotal_paise, tax_paise, total_paise, channel, ref_label, client_id, placed_by)
  values (p_rest, p_table, p_session, p_guest, v_num, nullif(left(btrim(coalesce(p_customer, '')), 60), ''),
          case when p_guests between 1 and 50 then p_guests end, nullif(left(btrim(coalesce(p_notes, '')), 300), ''),
          (p_priced->>'subtotal')::int, (p_priced->>'tax')::int, (p_priced->>'subtotal')::int + (p_priced->>'tax')::int,
          coalesce(p_channel, 'qr'), p_label, p_client_id, p_placed_by)
  returning id into v_id;
  insert into order_items (order_id, menu_item_id, name, unit_price_paise, qty, modifiers, notes, gst_rate_bp)
  select v_id, (l->>'itemId')::uuid, l->>'name', (l->>'unit')::int, (l->>'qty')::int, l->'chosen', l->>'notes', (l->>'gst')::int
    from jsonb_array_elements(p_priced->'lines') l;
  return jsonb_build_object('orderId', v_id, 'orderNumber', v_num);
end $$;

-- Guest ordering now goes through the shared pricing.
create or replace function place_order(p_slug text, p_token text, p_customer text, p_guests integer, p_notes text, p_lines jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_rest restaurants%rowtype; v_table dining_tables%rowtype;
begin
  select * into v_rest from restaurants where slug = p_slug;
  if not found then raise exception 'Restaurant not found.'; end if;
  select * into v_table from dining_tables where restaurant_id = v_rest.id and token = p_token and is_active;
  if not found then raise exception 'This QR code is no longer valid. Please ask staff for help.'; end if;
  if exists (select 1 from orders where table_id = v_table.id and session_id is null and created_at > now() - interval '4 seconds') then
    raise exception 'Please wait a moment before ordering again.';
  end if;
  return insert_order(v_rest.id, v_table.id, null, null, p_customer, p_guests, p_notes, 'qr', v_table.label, price_cart(v_rest.id, p_lines));
end $$;

-- ---------- the bill ----------
-- Everything about a check's money, computed from its orders: lines, discount, service charge, GST by rate
-- (split CGST/SGST), round-off, payments and what is still due. Guests' shares are pro-rata on their items.
create or replace function check_bill(p_session uuid) returns jsonb
language plpgsql security definer stable set search_path = public as $$
declare
  s table_sessions%rowtype; r restaurants%rowtype; g record;
  v_items bigint; v_disc bigint := 0; v_sc_bp integer; v_sc bigint; v_left bigint; v_share bigint; v_n integer; v_i integer := 0;
  v_groups jsonb := '[]'::jsonb; v_taxable bigint := 0; v_tax bigint := 0; v_cgst bigint := 0; v_sgst bigint := 0;
  v_gross bigint; v_total bigint; v_paid bigint; v_sc_done boolean := false; v_t bigint; v_x bigint; v_rate_sc integer;
begin
  select * into s from table_sessions where id = p_session;
  if not found then return null; end if;
  select * into r from restaurants where id = s.restaurant_id;

  select coalesce(sum(i.qty * i.unit_price_paise), 0) into v_items
    from order_items i join orders o on o.id = i.order_id
   where o.session_id = s.id and o.status <> 'cancelled' and i.voided_at is null and not i.is_comp;

  v_disc := case s.discount_kind
    when 'percent' then round(v_items * least(coalesce(s.discount_value, 0), 10000) / 10000.0)
    when 'flat' then coalesce(s.discount_value, 0)
    when 'points' then coalesce(s.discount_value, 0)::bigint * r.loyalty_point_paise
    else 0 end;
  v_disc := greatest(0, least(v_disc, v_items));

  v_sc_bp := case when s.service_waived or s.kind <> 'table' then 0 else coalesce(s.service_charge_bp, r.service_charge_bp) end;
  v_sc := round((v_items - v_disc) * v_sc_bp / 10000.0);
  v_rate_sc := r.gst_rate_bp;

  -- Spread the discount across GST rates by value; service charge is taxed at the restaurant rate.
  v_left := v_disc;
  select count(distinct coalesce(i.gst_rate_bp, r.gst_rate_bp)) into v_n
    from order_items i join orders o on o.id = i.order_id
   where o.session_id = s.id and o.status <> 'cancelled' and i.voided_at is null and not i.is_comp;
  for g in
    select coalesce(i.gst_rate_bp, r.gst_rate_bp) as rate, sum(i.qty * i.unit_price_paise)::bigint as base
      from order_items i join orders o on o.id = i.order_id
     where o.session_id = s.id and o.status <> 'cancelled' and i.voided_at is null and not i.is_comp
     group by 1 order by 1
  loop
    v_i := v_i + 1;
    v_share := case when v_i = v_n then v_left else round(v_disc * g.base / nullif(v_items, 0)::numeric) end;
    v_left := v_left - v_share;
    v_t := g.base - v_share + case when g.rate = v_rate_sc then v_sc else 0 end;
    if g.rate = v_rate_sc then v_sc_done := true; end if;
    v_x := round(v_t * g.rate / 10000.0);
    v_groups := v_groups || jsonb_build_object('rateBp', g.rate, 'taxablePaise', v_t, 'cgstPaise', v_x / 2, 'sgstPaise', v_x - v_x / 2);
    v_taxable := v_taxable + v_t; v_tax := v_tax + v_x; v_cgst := v_cgst + v_x / 2; v_sgst := v_sgst + (v_x - v_x / 2);
  end loop;
  if v_sc > 0 and not v_sc_done then
    v_x := round(v_sc * v_rate_sc / 10000.0);
    v_groups := v_groups || jsonb_build_object('rateBp', v_rate_sc, 'taxablePaise', v_sc, 'cgstPaise', v_x / 2, 'sgstPaise', v_x - v_x / 2);
    v_taxable := v_taxable + v_sc; v_tax := v_tax + v_x; v_cgst := v_cgst + v_x / 2; v_sgst := v_sgst + (v_x - v_x / 2);
  end if;

  v_gross := v_items - v_disc + v_sc + v_tax;
  v_total := case when r.round_off then round(v_gross / 100.0) * 100 else v_gross end;
  select coalesce(sum(amount_paise), 0) into v_paid from payments where session_id = s.id and voided_at is null;

  return jsonb_build_object(
    'sessionId', s.id, 'kind', s.kind, 'channel', s.channel,
    'label', coalesce((select label from dining_tables where id = s.table_id), s.label),
    'invoiceNo', s.invoice_no, 'settledAt', s.settled_at, 'openedAt', s.opened_at,
    'customer', case when s.customer_phone is null and s.customer_name is null then null
                     else jsonb_build_object('name', s.customer_name, 'phone', s.customer_phone, 'id', s.customer_id,
                       'points', (select points from customers where id = s.customer_id)) end,
    'lines', (select coalesce(jsonb_agg(jsonb_build_object(
        'id', i.id, 'orderId', o.id, 'orderNumber', o.order_number, 'orderStatus', o.status, 'name', i.name, 'qty', i.qty,
        'unitPaise', i.unit_price_paise, 'amountPaise', i.qty * i.unit_price_paise, 'gstRateBp', coalesce(i.gst_rate_bp, r.gst_rate_bp),
        'modifiers', i.modifiers, 'notes', i.notes, 'guest', (select name from session_guests where id = o.guest_id),
        'voided', i.voided_at is not null, 'voidReason', i.void_reason, 'comp', i.is_comp
      ) order by o.created_at, i.name), '[]'::jsonb)
      from order_items i join orders o on o.id = i.order_id where o.session_id = s.id and o.status <> 'cancelled'),
    'itemsPaise', v_items,
    'discount', case when s.discount_kind is null then null else jsonb_build_object('kind', s.discount_kind, 'value', s.discount_value, 'reason', s.discount_reason) end,
    'discountPaise', v_disc,
    'serviceChargeBp', v_sc_bp, 'serviceChargePaise', v_sc, 'serviceWaived', s.service_waived,
    'taxGroups', v_groups, 'taxablePaise', v_taxable, 'taxPaise', v_tax, 'cgstPaise', v_cgst, 'sgstPaise', v_sgst,
    'roundOffPaise', v_total - v_gross, 'totalPaise', v_total, 'paidPaise', v_paid, 'duePaise', v_total - v_paid,
    'activeOrders', (select count(*) from orders where session_id = s.id and status in ('placed', 'preparing', 'ready')),
    'payments', (select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'method', p.method, 'amountPaise', p.amount_paise,
                   'reference', p.reference, 'staff', p.staff_name, 'at', p.created_at) order by p.created_at), '[]'::jsonb)
                 from payments p where p.session_id = s.id and p.voided_at is null),
    'guests', (select coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'name', x.name, 'itemsPaise', x.amt,
                 'sharePaise', case when v_items = 0 then 0 else round(v_total * x.amt / v_items::numeric) end) order by x.joined_at), '[]'::jsonb)
               from (select sg.id, sg.name, sg.joined_at,
                            coalesce((select sum(i.qty * i.unit_price_paise) from order_items i join orders o on o.id = i.order_id
                                       where o.guest_id = sg.id and o.status <> 'cancelled' and i.voided_at is null and not i.is_comp), 0) amt
                       from session_guests sg where sg.session_id = s.id) x)
  );
end $$;

-- A settled check closes itself once nothing is left cooking or waiting to be served.
create or replace function close_if_done(p_session uuid) returns void
language sql security definer set search_path = public as $$
  update table_sessions set status = 'closed', closed_at = now(), close_reason = coalesce(close_reason, 'paid')
   where id = p_session and status = 'open' and settled_at is not null
     and not exists (select 1 from orders where session_id = p_session and status in ('placed', 'preparing', 'ready'));
$$;

create or replace function orders_close_settled() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.session_id is not null and new.status in ('served', 'cancelled') then perform close_if_done(new.session_id); end if;
  return new;
end $$;
drop trigger if exists orders_close_settled on orders;
create trigger orders_close_settled after update of status on orders for each row execute function orders_close_settled();

-- Invoice number, bill snapshot, loyalty points and customer stats; used by settle and by the attendant's "paid".
create or replace function finalize_check(p_session uuid, p_by text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare s table_sessions%rowtype; r restaurants%rowtype; v_bill jsonb; v_earn integer := 0; v_spend integer := 0;
begin
  select * into s from table_sessions where id = p_session for update;
  if s.settled_at is not null then return s.bill_snapshot; end if;
  select * into r from restaurants where id = s.restaurant_id;
  v_bill := check_bill(p_session);
  if s.customer_id is not null then
    if s.discount_kind = 'points' then v_spend := coalesce(s.discount_value, 0); end if;
    if r.loyalty_earn_bp > 0 then
      v_earn := floor((v_bill->>'totalPaise')::bigint * r.loyalty_earn_bp / 10000.0 / r.loyalty_point_paise);
    end if;
    update customers set points = greatest(0, points - v_spend + v_earn), visits = visits + 1,
           spent_paise = spent_paise + (v_bill->>'totalPaise')::bigint, last_visit_at = now(),
           name = coalesce(name, s.customer_name)
     where id = s.customer_id;
  end if;
  v_bill := v_bill || jsonb_build_object('invoiceNo', next_invoice_no(s.restaurant_id), 'settledAt', now(),
                                         'pointsEarned', v_earn, 'pointsRedeemed', v_spend, 'settledBy', p_by);
  update table_sessions set invoice_no = v_bill->>'invoiceNo', settled_at = now(), bill_snapshot = v_bill, closed_by = p_by
   where id = p_session;
  perform close_if_done(p_session);
  return v_bill;
end $$;

-- Old sessions: tables auto-close as before; counter checks only close once settled.
create or replace function sweep_sessions(p_rest uuid) returns void
language plpgsql security definer set search_path = public, extensions as $$
begin
  update table_sessions s set status = 'closed', closed_at = now(), close_reason = 'auto'
   where s.restaurant_id = p_rest and s.status = 'open' and s.kind = 'table' and s.settled_at is null
     and not exists (select 1 from payments p where p.session_id = s.id and p.voided_at is null)
     and (
       (s.bill_number is not null
         and coalesce((select max(o.updated_at) from orders o where o.session_id = s.id), s.opened_at) < now() - interval '45 minutes'
         and not exists (select 1 from orders o where o.session_id = s.id and o.status in ('placed', 'preparing', 'ready')))
       or coalesce((select max(o.updated_at) from orders o where o.session_id = s.id), s.opened_at) < now() - interval '3 hours'
     );
  update table_sessions s set status = 'closed', closed_at = now(), close_reason = 'paid'
   where s.restaurant_id = p_rest and s.status = 'open' and s.settled_at is not null
     and not exists (select 1 from orders o where o.session_id = s.id and o.status in ('placed', 'preparing', 'ready'));
end $$;

-- The attendant's "paid" now also produces an invoice.
create or replace function staff_close_session(p_slug text, p_pin text, p_role text, p_session uuid, p_reason text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_chk jsonb; v_rest uuid;
begin
  v_chk := staff_check(p_slug, p_pin, p_role);
  if v_chk ? 'error' then return v_chk; end if;
  if p_role not in ('attendant', 'cashier') then return jsonb_build_object('error', 'Only the attendant or cashier can close a table.'); end if;
  v_rest := (v_chk->>'rest')::uuid;
  if not exists (select 1 from table_sessions where id = p_session and restaurant_id = v_rest and status = 'open') then
    return jsonb_build_object('ok', true);
  end if;
  if p_reason = 'left_unpaid' then
    update table_sessions set status = 'closed', closed_at = now(), close_reason = 'left_unpaid', closed_by = v_chk->>'staffName' where id = p_session;
    perform audit(v_chk, 'left_unpaid', (select coalesce(t.label, s.label) from table_sessions s left join dining_tables t on t.id = s.table_id where s.id = p_session), check_bill(p_session) -> 'totalPaise');
  else
    perform finalize_check(p_session, v_chk->>'staffName');
    update table_sessions set status = 'closed', closed_at = now(), close_reason = 'paid' where id = p_session and status = 'open';
  end if;
  return jsonb_build_object('ok', true);
end $$;

-- ---------- boards, now including counter orders ----------
create or replace function order_json(o orders) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'id', o.id, 'number', o.order_number, 'status', o.status,
    'table', coalesce((select label from dining_tables where id = o.table_id), o.ref_label, 'Counter'),
    'channel', o.channel, 'kind', (select kind from table_sessions where id = o.session_id),
    'customer', o.customer_name, 'guests', o.guest_count, 'notes', o.notes, 'totalPaise', o.total_paise,
    'createdAt', o.created_at, 'updatedAt', o.updated_at, 'kotPrintedAt', o.kot_printed_at, 'placedBy', o.placed_by,
    'items', (select coalesce(jsonb_agg(jsonb_build_object('id', i.id, 'name', i.name, 'qty', i.qty, 'notes', i.notes, 'modifiers', i.modifiers,
                 'unitPaise', i.unit_price_paise, 'voided', i.voided_at is not null) order by i.name), '[]'::jsonb)
              from order_items i where i.order_id = o.id))
$$;

create or replace function staff_board(p_slug text, p_pin text, p_role text) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare v_rest uuid; v_chk jsonb;
begin
  v_chk := staff_check(p_slug, p_pin, p_role);
  if v_chk ? 'error' then return v_chk; end if;
  v_rest := (v_chk->>'rest')::uuid;
  return jsonb_build_object(
    'now', now(),
    'me', jsonb_build_object('name', v_chk->>'staffName', 'role', v_chk->>'staffRole'),
    'tables', (select coalesce(jsonb_agg(jsonb_build_object('id', t.id, 'label', t.label) order by t.label), '[]'::jsonb)
                 from dining_tables t where t.restaurant_id = v_rest and t.is_active),
    'orders', (select coalesce(jsonb_agg(order_json(o) order by o.created_at), '[]'::jsonb)
      from orders o
      where o.restaurant_id = v_rest
        and (o.status in ('placed', 'preparing', 'ready')
             or (p_role in ('attendant', 'cashier') and o.status in ('served', 'cancelled') and o.updated_at > now() - interval '45 minutes'))));
end $$;

create or replace function staff_mark_printed(p_slug text, p_pin text, p_role text, p_order_ids uuid[]) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_chk jsonb;
begin
  v_chk := staff_check(p_slug, p_pin, p_role);
  if v_chk ? 'error' then return v_chk; end if;
  update orders set kot_printed_at = coalesce(kot_printed_at, now())
   where id = any (p_order_ids) and restaurant_id = (v_chk->>'rest')::uuid;
  return jsonb_build_object('ok', true);
end $$;

-- The cashier can also cancel and move orders along like the attendant.
create or replace function staff_set_status(p_slug text, p_pin text, p_role text, p_order_id uuid, p_status order_status) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare v_rest uuid; v_chk jsonb; v_cur order_status; v_ok boolean; v_num integer;
begin
  v_chk := staff_check(p_slug, p_pin, p_role);
  if v_chk ? 'error' then return v_chk; end if;
  v_rest := (v_chk->>'rest')::uuid;
  select status, order_number into v_cur, v_num from orders where id = p_order_id and restaurant_id = v_rest for update;
  if v_cur is null then raise exception 'Order not found.'; end if;
  v_ok := case p_role
    when 'kitchen' then (v_cur, p_status) in (('placed','preparing'), ('preparing','ready'), ('ready','preparing'), ('preparing','placed'))
    else (v_cur, p_status) in (('ready','served'), ('placed','cancelled'), ('preparing','cancelled'), ('ready','cancelled'), ('served','ready'), ('cancelled','placed'),
                               ('placed','served'), ('preparing','served'))
  end;
  if not v_ok then raise exception 'Cannot move an order from % to %.', v_cur, p_status; end if;
  update orders set status = p_status, updated_at = now() where id = p_order_id;
  if p_status = 'cancelled' then perform audit(v_chk, 'cancel_order', '#' || v_num, null); end if;
  return jsonb_build_object('ok', true);
end $$;

-- ---------- staff RPCs for the POS (cashier screen) and captains (attendant screen) ----------
create or replace function pos_menu(p_slug text, p_pin text, p_role text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_chk jsonb; v_rest uuid;
begin
  v_chk := staff_gate(p_slug, p_pin, p_role, 'order');
  if v_chk ? 'error' then return v_chk; end if;
  v_rest := (v_chk->>'rest')::uuid;
  return jsonb_build_object(
    'categories', (select coalesce(jsonb_agg(jsonb_build_object('id', id, 'name', name) order by sort_order), '[]'::jsonb) from categories where restaurant_id = v_rest),
    'items', (select coalesce(jsonb_agg(jsonb_build_object('id', m.id, 'categoryId', m.category_id, 'name', m.name, 'pricePaise', m.price_paise,
        'available', m.is_available, 'imageUrl', m.image_url,
        'groups', (select coalesce(jsonb_agg(jsonb_build_object('id', g.id, 'name', g.name, 'min', g.min_select, 'max', g.max_select,
            'options', (select coalesce(jsonb_agg(jsonb_build_object('id', o.id, 'name', o.name, 'priceDeltaPaise', o.price_delta_paise, 'isDefault', o.is_default)
                         order by o.sort_order), '[]'::jsonb) from modifier_options o where o.group_id = g.id)) order by g.sort_order), '[]'::jsonb)
            from modifier_groups g where g.menu_item_id = m.id)) order by c.sort_order, m.sort_order, m.name), '[]'::jsonb)
      from menu_items m join categories c on c.id = m.category_id where m.restaurant_id = v_rest),
    'tables', (select coalesce(jsonb_agg(jsonb_build_object('id', t.id, 'label', t.label,
        'sessionId', (select s.id from table_sessions s where s.table_id = t.id and s.status = 'open')) order by t.label), '[]'::jsonb)
      from dining_tables t where t.restaurant_id = v_rest and t.is_active),
    'settings', (select jsonb_build_object('name', name, 'legalName', legal_name, 'address', address, 'phone', phone, 'gstin', gstin, 'fssai', fssai,
        'upiVpa', upi_vpa, 'upiPayee', coalesce(upi_payee, name), 'printWidth', print_width, 'billFooter', bill_footer,
        'serviceChargeBp', service_charge_bp, 'loyaltyEarnBp', loyalty_earn_bp, 'loyaltyPointPaise', loyalty_point_paise)
      from restaurants where id = v_rest),
    'me', jsonb_build_object('name', v_chk->>'staffName', 'role', v_chk->>'staffRole',
       'canMoney', staff_can(v_chk, 'money'), 'canManage', staff_can(v_chk, 'manage')));
end $$;

-- Customer by phone (10 digits) for this restaurant, created if new.
create or replace function upsert_customer(p_rest uuid, p_phone text, p_name text) returns uuid
language plpgsql security definer set search_path = public as $$
declare v_phone text := right(regexp_replace(coalesce(p_phone, ''), '\D', '', 'g'), 10); v_id uuid;
begin
  if length(v_phone) <> 10 then return null; end if;
  insert into customers (restaurant_id, phone, name) values (p_rest, v_phone, nullif(left(btrim(coalesce(p_name, '')), 60), ''))
  on conflict (restaurant_id, phone) do update set name = coalesce(nullif(left(btrim(coalesce(excluded.name, '')), 60), ''), customers.name)
  returning id into v_id;
  return v_id;
end $$;

-- Opens a check: {kind: table|takeaway|delivery|online, tableId?, partySize?, customerName?, customerPhone?, channel?, externalRef?, address?}.
-- For a table that is already open, returns its check.
create or replace function open_check(p_rest uuid, p_c jsonb, p_by text) returns uuid
language plpgsql security definer set search_path = public as $$
declare v_kind text := coalesce(p_c->>'kind', 'takeaway'); v_channel text := coalesce(nullif(p_c->>'channel', ''), 'pos');
  v_table uuid; v_id uuid; v_code text; v_cust uuid; v_label text; v_ext text := nullif(btrim(coalesce(p_c->>'externalRef', '')), '');
  chars constant text := 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; i integer;
begin
  if v_kind not in ('table', 'takeaway', 'delivery', 'online') then raise exception 'Unknown order type.'; end if;
  if v_channel not in ('pos', 'phone', 'zomato', 'swiggy', 'other') then raise exception 'Unknown channel.'; end if;
  if v_kind = 'table' then
    select id, label into v_table, v_label from dining_tables where id = (p_c->>'tableId')::uuid and restaurant_id = p_rest and is_active;
    if v_table is null then raise exception 'Pick a table.'; end if;
    select id into v_id from table_sessions where table_id = v_table and status = 'open';
    if v_id is not null then return v_id; end if;
  end if;
  if v_ext is not null then
    select id into v_id from table_sessions where restaurant_id = p_rest and channel = v_channel and external_ref = v_ext;
    if v_id is not null then return v_id; end if;
  end if;
  loop
    v_code := '';
    for i in 1..4 loop v_code := v_code || substr(chars, 1 + floor(random() * length(chars))::int, 1); end loop;
    exit when not exists (select 1 from table_sessions where restaurant_id = p_rest and status = 'open' and code = v_code);
  end loop;
  v_cust := upsert_customer(p_rest, p_c->>'customerPhone', p_c->>'customerName');
  if v_kind <> 'table' then
    v_label := case v_channel when 'zomato' then 'Zomato' when 'swiggy' then 'Swiggy' when 'phone' then 'Phone'
               else initcap(v_kind) end
               || coalesce(' #' || v_ext, ' · ' || nullif(left(btrim(coalesce(p_c->>'customerName', '')), 24), ''), ' ' || v_code);
  end if;
  insert into table_sessions (restaurant_id, table_id, code, party_size, kind, channel, label, external_ref, customer_name, customer_phone,
                              customer_id, delivery_address, opened_by)
  values (p_rest, v_table, v_code, greatest(1, least(coalesce((p_c->>'partySize')::int, 1), 50)), v_kind,
          case when v_kind = 'table' then 'pos' else v_channel end, v_label, v_ext,
          nullif(left(btrim(coalesce(p_c->>'customerName', '')), 60), ''),
          (select phone from customers where id = v_cust), v_cust, nullif(left(btrim(coalesce(p_c->>'address', '')), 300), ''), p_by)
  returning id into v_id;
  return v_id;
exception when unique_violation then
  if v_table is not null then return (select id from table_sessions where table_id = v_table and status = 'open'); end if;
  if v_ext is not null then return (select id from table_sessions where restaurant_id = p_rest and channel = v_channel and external_ref = v_ext); end if;
  raise;
end $$;

-- One call to open (or reuse) a check and send an order to the kitchen. p_check: as open_check, or {sessionId}.
create or replace function pos_place_order(p_slug text, p_pin text, p_role text, p_check jsonb, p_lines jsonb, p_notes text, p_client_id text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_chk jsonb; v_rest uuid; v_sid uuid; s table_sessions%rowtype; v_res jsonb; v_label text;
begin
  v_chk := staff_gate(p_slug, p_pin, p_role, 'order');
  if v_chk ? 'error' then return v_chk; end if;
  v_rest := (v_chk->>'rest')::uuid;
  if p_client_id is not null and exists (select 1 from orders where restaurant_id = v_rest and client_id = p_client_id) then
    return (select jsonb_build_object('orderId', id, 'orderNumber', order_number, 'sessionId', session_id, 'duplicate', true)
              from orders where restaurant_id = v_rest and client_id = p_client_id);
  end if;
  if nullif(p_check->>'sessionId', '') is not null then
    select id into v_sid from table_sessions where id = (p_check->>'sessionId')::uuid and restaurant_id = v_rest and status = 'open';
    if v_sid is null then return jsonb_build_object('error', 'That bill is already closed.'); end if;
  else
    v_sid := open_check(v_rest, p_check, v_chk->>'staffName');
  end if;
  select * into s from table_sessions where id = v_sid;
  if s.settled_at is not null then return jsonb_build_object('error', 'This bill is already paid. Start a new one.'); end if;
  v_label := coalesce((select label from dining_tables where id = s.table_id), s.label);
  v_res := insert_order(v_rest, s.table_id, s.id, null, s.customer_name, case when s.kind = 'table' then s.party_size end, p_notes,
                        case when s.kind = 'table' then 'pos' else s.channel end, v_label, price_cart(v_rest, p_lines), p_client_id, v_chk->>'staffName');
  return v_res || jsonb_build_object('sessionId', s.id);
end $$;

-- Open checks with their money, for the cashier's list.
create or replace function pos_checks(p_slug text, p_pin text, p_role text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_chk jsonb; v_rest uuid;
begin
  v_chk := staff_gate(p_slug, p_pin, p_role, 'order');
  if v_chk ? 'error' then return v_chk; end if;
  v_rest := (v_chk->>'rest')::uuid;
  perform sweep_sessions(v_rest);
  return jsonb_build_object('now', now(), 'checks', (select coalesce(jsonb_agg(c order by c->>'openedAt'), '[]'::jsonb) from (
    select jsonb_build_object('id', s.id, 'kind', s.kind, 'channel', s.channel, 'label', coalesce(t.label, s.label), 'tableId', s.table_id,
      'code', s.code, 'partySize', s.party_size, 'openedAt', s.opened_at, 'customerName', s.customer_name, 'customerPhone', s.customer_phone,
      'billRequested', s.bill_requested_at is not null, 'guestPaidClaim', s.guest_paid_claim, 'settled', s.settled_at is not null,
      'invoiceNo', s.invoice_no,
      'totalPaise', (b->>'totalPaise')::bigint, 'paidPaise', (b->>'paidPaise')::bigint, 'duePaise', (b->>'duePaise')::bigint,
      'activeOrders', (b->>'activeOrders')::int,
      'readyOrders', (select count(*) from orders o where o.session_id = s.id and o.status = 'ready')) c
      from table_sessions s left join dining_tables t on t.id = s.table_id
      cross join lateral (select check_bill(s.id) b) x
     where s.restaurant_id = v_rest and s.status = 'open') q));
end $$;

create or replace function pos_check(p_slug text, p_pin text, p_role text, p_session uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_chk jsonb;
begin
  v_chk := staff_gate(p_slug, p_pin, p_role, 'order');
  if v_chk ? 'error' then return v_chk; end if;
  if not exists (select 1 from table_sessions where id = p_session and restaurant_id = (v_chk->>'rest')::uuid) then
    return jsonb_build_object('error', 'Bill not found.');
  end if;
  return coalesce((select bill_snapshot || jsonb_build_object('payments', check_bill(id)->'payments')
                     from table_sessions where id = p_session and settled_at is not null), check_bill(p_session))
         || jsonb_build_object('status', (select status from table_sessions where id = p_session),
                               'deliveryAddress', (select delivery_address from table_sessions where id = p_session),
                               'externalRef', (select external_ref from table_sessions where id = p_session));
end $$;

-- Helper for money actions: returns the gate result plus the open, unsettled check, or an error.
create or replace function pos_money_gate(p_slug text, p_pin text, p_role text, p_session uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_chk jsonb; s table_sessions%rowtype;
begin
  v_chk := staff_gate(p_slug, p_pin, p_role, 'money');
  if v_chk ? 'error' then return v_chk; end if;
  select * into s from table_sessions where id = p_session and restaurant_id = (v_chk->>'rest')::uuid;
  if not found then return jsonb_build_object('error', 'Bill not found.'); end if;
  if s.settled_at is not null then return jsonb_build_object('error', 'This bill is already settled.'); end if;
  if s.status <> 'open' then return jsonb_build_object('error', 'This bill is closed.'); end if;
  return v_chk || jsonb_build_object('label', coalesce((select label from dining_tables where id = s.table_id), s.label));
end $$;

-- Void (remove, stock returned) or comp (free, stock used) one line.
create or replace function pos_void_item(p_slug text, p_pin text, p_role text, p_item_id uuid, p_reason text, p_comp boolean default false) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_chk jsonb; i order_items%rowtype; o orders%rowtype; r record; v_reason text := nullif(left(btrim(coalesce(p_reason, '')), 120), '');
begin
  select * into i from order_items where id = p_item_id;
  if not found then return jsonb_build_object('error', 'Item not found.'); end if;
  select * into o from orders where id = i.order_id;
  if o.session_id is null then return jsonb_build_object('error', 'This order is not on a bill.'); end if;
  v_chk := pos_money_gate(p_slug, p_pin, p_role, o.session_id);
  if v_chk ? 'error' then return v_chk; end if;
  if o.restaurant_id <> (v_chk->>'rest')::uuid then return jsonb_build_object('error', 'Item not found.'); end if;
  if v_reason is null then return jsonb_build_object('error', 'Give a reason.'); end if;
  if i.voided_at is not null or i.is_comp then return jsonb_build_object('error', 'Already removed from the bill.'); end if;
  if coalesce(p_comp, false) then
    update order_items set is_comp = true, void_reason = v_reason, voided_by = v_chk->>'staffName' where id = i.id;
  else
    update order_items set voided_at = now(), void_reason = v_reason, voided_by = v_chk->>'staffName' where id = i.id;
    for r in select rl.inventory_item_id inv, rl.qty_per_portion * i.qty as q from recipe_lines rl join inventory_items ii on ii.id = rl.inventory_item_id
              where rl.menu_item_id = i.menu_item_id and ii.is_active loop
      update inventory_items set qty_on_hand = qty_on_hand + r.q, updated_at = now() where id = r.inv;
      insert into stock_movements (restaurant_id, inventory_item_id, delta, reason, order_id, note) values (o.restaurant_id, r.inv, r.q, 'cancel', o.id, 'void');
    end loop;
    perform inv_reenable(o.restaurant_id);
    -- An order with nothing left on it is cancelled so the kitchen stops.
    if not exists (select 1 from order_items where order_id = o.id and voided_at is null) and o.status in ('placed', 'preparing', 'ready') then
      update orders set status = 'cancelled', updated_at = now() where id = o.id;
    end if;
  end if;
  perform audit(v_chk, case when p_comp then 'comp_item' else 'void_item' end, v_chk->>'label',
                jsonb_build_object('item', i.name, 'qty', i.qty, 'amountPaise', i.qty * i.unit_price_paise, 'reason', v_reason, 'order', o.order_number));
  return check_bill(o.session_id);
end $$;

-- Discount on the whole bill: kind percent (value in basis points), flat (paise) or points (number of points); null kind clears.
create or replace function pos_set_discount(p_slug text, p_pin text, p_role text, p_session uuid, p_kind text, p_value integer, p_reason text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_chk jsonb; s table_sessions%rowtype; v_reason text := nullif(left(btrim(coalesce(p_reason, '')), 120), '');
begin
  v_chk := pos_money_gate(p_slug, p_pin, p_role, p_session);
  if v_chk ? 'error' then return v_chk; end if;
  select * into s from table_sessions where id = p_session;
  if p_kind is null then
    update table_sessions set discount_kind = null, discount_value = null, discount_reason = null where id = p_session;
    perform audit(v_chk, 'remove_discount', v_chk->>'label', null);
    return check_bill(p_session);
  end if;
  if p_kind not in ('percent', 'flat', 'points') or p_value is null or p_value <= 0 then return jsonb_build_object('error', 'Enter a discount.'); end if;
  if p_kind = 'percent' and p_value > 10000 then return jsonb_build_object('error', 'A discount cannot be more than 100%.'); end if;
  if p_kind = 'percent' and p_value > 2000 and not staff_can(v_chk, 'manage') then
    return jsonb_build_object('error', 'Discounts above 20% need a manager.');
  end if;
  if p_kind = 'points' then
    if s.customer_id is null then return jsonb_build_object('error', 'Add the customer''s phone number first.'); end if;
    if (select points from customers where id = s.customer_id) < p_value then return jsonb_build_object('error', 'The customer does not have that many points.'); end if;
  elsif v_reason is null then
    return jsonb_build_object('error', 'Give a reason for the discount.');
  end if;
  update table_sessions set discount_kind = p_kind, discount_value = p_value, discount_reason = v_reason where id = p_session;
  perform audit(v_chk, 'discount', v_chk->>'label', jsonb_build_object('kind', p_kind, 'value', p_value, 'reason', v_reason));
  return check_bill(p_session);
end $$;

create or replace function pos_set_service(p_slug text, p_pin text, p_role text, p_session uuid, p_waived boolean) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_chk jsonb;
begin
  v_chk := pos_money_gate(p_slug, p_pin, p_role, p_session);
  if v_chk ? 'error' then return v_chk; end if;
  update table_sessions set service_waived = coalesce(p_waived, false) where id = p_session;
  perform audit(v_chk, case when p_waived then 'waive_service' else 'add_service' end, v_chk->>'label', null);
  return check_bill(p_session);
end $$;

create or replace function pos_set_customer(p_slug text, p_pin text, p_role text, p_session uuid, p_phone text, p_name text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_chk jsonb; v_cust uuid;
begin
  v_chk := staff_gate(p_slug, p_pin, p_role, 'order');
  if v_chk ? 'error' then return v_chk; end if;
  if not exists (select 1 from table_sessions where id = p_session and restaurant_id = (v_chk->>'rest')::uuid and settled_at is null) then
    return jsonb_build_object('error', 'Bill not found or already settled.');
  end if;
  v_cust := upsert_customer((v_chk->>'rest')::uuid, p_phone, p_name);
  if v_cust is null then return jsonb_build_object('error', 'Enter a 10-digit phone number.'); end if;
  update table_sessions s set customer_id = v_cust, customer_phone = c.phone, customer_name = coalesce(c.name, s.customer_name),
         discount_kind = case when s.discount_kind = 'points' and s.customer_id is distinct from v_cust then null else s.discount_kind end,
         discount_value = case when s.discount_kind = 'points' and s.customer_id is distinct from v_cust then null else s.discount_value end
    from customers c where c.id = v_cust and s.id = p_session;
  return check_bill(p_session);
end $$;

-- Record money taken (positive) or refunded (negative, manager only).
create or replace function pos_add_payment(p_slug text, p_pin text, p_role text, p_session uuid, p_method text, p_amount integer, p_reference text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_chk jsonb; v_due bigint;
begin
  v_chk := pos_money_gate(p_slug, p_pin, p_role, p_session);
  if v_chk ? 'error' then return v_chk; end if;
  if p_method not in ('upi', 'cash', 'card', 'online', 'other') then return jsonb_build_object('error', 'Pick how they paid.'); end if;
  if p_amount is null or p_amount = 0 then return jsonb_build_object('error', 'Enter an amount.'); end if;
  if p_amount < 0 and not staff_can(v_chk, 'manage') then return jsonb_build_object('error', 'Refunds need a manager.'); end if;
  v_due := (check_bill(p_session)->>'duePaise')::bigint;
  if p_amount > 0 and p_amount > v_due then
    return jsonb_build_object('error', 'That is more than the ₹' || trim(to_char(v_due / 100.0, 'FM999999990.00')) || ' due. For cash, enter the bill amount and give change.');
  end if;
  insert into payments (restaurant_id, session_id, method, amount_paise, reference, staff_name)
  values ((v_chk->>'rest')::uuid, p_session, p_method, p_amount, nullif(left(btrim(coalesce(p_reference, '')), 80), ''), v_chk->>'staffName');
  if p_amount < 0 then perform audit(v_chk, 'refund', v_chk->>'label', jsonb_build_object('method', p_method, 'amountPaise', p_amount)); end if;
  return check_bill(p_session);
end $$;

create or replace function pos_remove_payment(p_slug text, p_pin text, p_role text, p_payment_id uuid, p_reason text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_chk jsonb; p payments%rowtype;
begin
  select * into p from payments where id = p_payment_id and voided_at is null;
  if not found then return jsonb_build_object('error', 'Payment not found.'); end if;
  v_chk := pos_money_gate(p_slug, p_pin, p_role, p.session_id);
  if v_chk ? 'error' then return v_chk; end if;
  if p.restaurant_id <> (v_chk->>'rest')::uuid then return jsonb_build_object('error', 'Payment not found.'); end if;
  update payments set voided_at = now(), void_reason = nullif(left(btrim(coalesce(p_reason, '')), 120), '') where id = p.id;
  perform audit(v_chk, 'remove_payment', v_chk->>'label', jsonb_build_object('method', p.method, 'amountPaise', p.amount_paise, 'reason', p_reason));
  return check_bill(p.session_id);
end $$;

-- Settle: needs nothing due. Gives the invoice number and closes the check once the kitchen is done.
create or replace function pos_settle(p_slug text, p_pin text, p_role text, p_session uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_chk jsonb; v_bill jsonb;
begin
  v_chk := pos_money_gate(p_slug, p_pin, p_role, p_session);
  if v_chk ? 'error' then return v_chk; end if;
  v_bill := check_bill(p_session);
  if (v_bill->>'itemsPaise')::bigint = 0 and jsonb_array_length(v_bill->'lines') = 0 then
    return jsonb_build_object('error', 'There is nothing on this bill.');
  end if;
  if (v_bill->>'duePaise')::bigint > 0 then
    return jsonb_build_object('error', 'Still ₹' || trim(to_char((v_bill->>'duePaise')::bigint / 100.0, 'FM999999990.00')) || ' to collect.');
  end if;
  if (v_bill->>'duePaise')::bigint < 0 then return jsonb_build_object('error', 'More was taken than the bill. Remove or refund the extra first.'); end if;
  v_bill := finalize_check(p_session, v_chk->>'staffName');
  perform audit(v_chk, 'settle', v_chk->>'label', jsonb_build_object('invoice', v_bill->>'invoiceNo', 'totalPaise', v_bill->'totalPaise'));
  return v_bill || jsonb_build_object('status', (select status from table_sessions where id = p_session));
end $$;

-- Close a check that has nothing on it (opened by mistake), or that left without paying (manager).
create or replace function pos_close_check(p_slug text, p_pin text, p_role text, p_session uuid, p_reason text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_chk jsonb; v_bill jsonb;
begin
  v_chk := staff_gate(p_slug, p_pin, p_role, 'money');
  if v_chk ? 'error' then return v_chk; end if;
  if not exists (select 1 from table_sessions where id = p_session and restaurant_id = (v_chk->>'rest')::uuid and status = 'open') then
    return jsonb_build_object('error', 'Bill not found.');
  end if;
  v_bill := check_bill(p_session);
  if (v_bill->>'activeOrders')::int > 0 then return jsonb_build_object('error', 'Orders are still in the kitchen. Cancel them first.'); end if;
  if (v_bill->>'totalPaise')::bigint > 0 and (v_bill->>'duePaise')::bigint <= 0 then return jsonb_build_object('error', 'This bill is paid. Settle it instead.'); end if;
  if (v_bill->>'totalPaise')::bigint > 0 and not staff_can(v_chk, 'manage') then return jsonb_build_object('error', 'Only a manager can close an unpaid bill.'); end if;
  update table_sessions set status = 'closed', closed_at = now(), closed_by = v_chk->>'staffName',
         close_reason = case when (v_bill->>'totalPaise')::bigint > 0 then 'left_unpaid' else 'empty' end
   where id = p_session;
  perform audit(v_chk, case when (v_bill->>'totalPaise')::bigint > 0 then 'left_unpaid' else 'close_empty' end,
                coalesce(v_bill->>'label', ''), jsonb_build_object('duePaise', v_bill->'duePaise', 'reason', p_reason));
  return jsonb_build_object('ok', true);
end $$;

-- Move a check to a free table.
create or replace function pos_transfer(p_slug text, p_pin text, p_role text, p_session uuid, p_table_id uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_chk jsonb; v_rest uuid; v_from text; v_to text;
begin
  v_chk := staff_gate(p_slug, p_pin, p_role, 'order');
  if v_chk ? 'error' then return v_chk; end if;
  v_rest := (v_chk->>'rest')::uuid;
  select label into v_to from dining_tables where id = p_table_id and restaurant_id = v_rest and is_active;
  if v_to is null then return jsonb_build_object('error', 'Pick a table.'); end if;
  if exists (select 1 from table_sessions where table_id = p_table_id and status = 'open') then
    return jsonb_build_object('error', v_to || ' is in use. Merge the bills instead.');
  end if;
  select coalesce(t.label, s.label) into v_from from table_sessions s left join dining_tables t on t.id = s.table_id
   where s.id = p_session and s.restaurant_id = v_rest and s.status = 'open';
  if v_from is null then return jsonb_build_object('error', 'Bill not found.'); end if;
  update table_sessions set table_id = p_table_id, kind = 'table', label = null where id = p_session;
  update orders set table_id = p_table_id, ref_label = v_to where session_id = p_session;
  perform audit(v_chk, 'transfer', v_from, jsonb_build_object('to', v_to));
  return jsonb_build_object('ok', true);
end $$;

-- Merge one open check into another (orders, guests and payments move; the first closes).
create or replace function pos_merge(p_slug text, p_pin text, p_role text, p_from uuid, p_into uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_chk jsonb; v_rest uuid; a table_sessions%rowtype; b table_sessions%rowtype;
begin
  v_chk := staff_gate(p_slug, p_pin, p_role, 'order');
  if v_chk ? 'error' then return v_chk; end if;
  v_rest := (v_chk->>'rest')::uuid;
  if p_from = p_into then return jsonb_build_object('error', 'Pick two different bills.'); end if;
  select * into a from table_sessions where id = p_from and restaurant_id = v_rest and status = 'open' and settled_at is null;
  select * into b from table_sessions where id = p_into and restaurant_id = v_rest and status = 'open' and settled_at is null;
  if a.id is null or b.id is null then return jsonb_build_object('error', 'Both bills must be open and unpaid.'); end if;
  update orders set session_id = b.id, table_id = b.table_id,
         ref_label = coalesce((select label from dining_tables where id = b.table_id), b.label) where session_id = a.id;
  update session_guests set session_id = b.id where session_id = a.id;
  update payments set session_id = b.id where session_id = a.id;
  update table_sessions set party_size = least(50, b.party_size + a.party_size),
         customer_id = coalesce(b.customer_id, a.customer_id), customer_phone = coalesce(b.customer_phone, a.customer_phone),
         customer_name = coalesce(b.customer_name, a.customer_name) where id = b.id;
  update table_sessions set status = 'closed', closed_at = now(), close_reason = 'merged', closed_by = v_chk->>'staffName' where id = a.id;
  perform audit(v_chk, 'merge', coalesce((select label from dining_tables where id = a.table_id), a.label),
                jsonb_build_object('into', coalesce((select label from dining_tables where id = b.table_id), b.label)));
  return jsonb_build_object('ok', true);
end $$;

-- ---------- guests see the real bill and can pay by UPI ----------
create or replace function get_session(p_slug text, p_token text, p_session uuid, p_guest uuid, p_secret uuid) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare s table_sessions%rowtype; v_rest restaurants%rowtype; v_label text; v_ready boolean; v_me text; v_bill jsonb;
begin
  select * into s from table_sessions where id = p_session;
  if not found or not exists (select 1 from session_guests where id = p_guest and session_id = p_session and secret = p_secret) then
    return jsonb_build_object('error', 'not_found');
  end if;
  if s.status = 'closed' then return jsonb_build_object('closed', true, 'invoiceNo', s.invoice_no); end if;
  select * into v_rest from restaurants where id = s.restaurant_id;
  select label into v_label from dining_tables where id = s.table_id;
  select name into v_me from session_guests where id = p_guest;
  v_ready := exists (select 1 from orders where session_id = s.id and status <> 'cancelled')
         and not exists (select 1 from orders where session_id = s.id and status in ('placed', 'preparing', 'ready'));
  if v_ready and s.bill_number is null then
    update table_sessions set bill_number = nextval('bill_seq') where id = s.id returning * into s;
  end if;
  v_bill := coalesce(s.bill_snapshot, check_bill(s.id));
  return jsonb_build_object(
    'tableLabel', v_label, 'code', s.code, 'partySize', s.party_size, 'openedAt', s.opened_at,
    'billRequested', s.bill_requested_at is not null, 'billReady', v_ready, 'billNumber', s.bill_number,
    'me', jsonb_build_object('id', p_guest, 'name', v_me),
    'restaurant', jsonb_build_object('name', v_rest.name, 'address', v_rest.address, 'gstRateBp', v_rest.gst_rate_bp, 'gstin', v_rest.gstin,
                                     'upiVpa', v_rest.upi_vpa, 'upiPayee', coalesce(v_rest.upi_payee, v_rest.name)),
    'bill', jsonb_build_object('itemsPaise', v_bill->'itemsPaise', 'discountPaise', v_bill->'discountPaise', 'serviceChargePaise', v_bill->'serviceChargePaise',
                               'cgstPaise', v_bill->'cgstPaise', 'sgstPaise', v_bill->'sgstPaise', 'roundOffPaise', v_bill->'roundOffPaise',
                               'totalPaise', v_bill->'totalPaise', 'paidPaise', (check_bill(s.id)->'paidPaise'),
                               'duePaise', (v_bill->>'totalPaise')::bigint - (check_bill(s.id)->>'paidPaise')::bigint,
                               'invoiceNo', s.invoice_no, 'guests', v_bill->'guests', 'paidClaim', s.guest_paid_claim),
    'guests', (select coalesce(jsonb_agg(jsonb_build_object('id', g.id, 'name', g.name) order by g.joined_at), '[]'::jsonb) from session_guests g where g.session_id = s.id),
    'orders', (select coalesce(jsonb_agg(jsonb_build_object(
        'id', o.id, 'number', o.order_number, 'status', o.status, 'guestId', o.guest_id, 'createdAt', o.created_at,
        'subtotalPaise', o.subtotal_paise, 'taxPaise', o.tax_paise, 'totalPaise', o.total_paise,
        'items', (select coalesce(jsonb_agg(jsonb_build_object('name', i.name, 'qty', i.qty, 'unitPaise', i.unit_price_paise,
                    'voided', i.voided_at is not null, 'comp', i.is_comp) order by i.name), '[]'::jsonb)
                    from order_items i where i.order_id = o.id)
      ) order by o.created_at), '[]'::jsonb) from orders o where o.session_id = s.id));
end $$;

-- "I've paid by UPI" from a guest: shows on the cashier's screen to check against the bank app.
create or replace function guest_paid_claim(p_session uuid, p_guest uuid, p_secret uuid, p_note text) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare s table_sessions%rowtype; v_name text;
begin
  s := session_guest(p_session, p_guest, p_secret);
  select name into v_name from session_guests where id = p_guest;
  update table_sessions set guest_paid_claim = left(v_name || ' paid by UPI' || coalesce(' · ' || nullif(btrim(p_note), ''), ''), 120),
         bill_requested_at = coalesce(bill_requested_at, now())
   where id = s.id;
  return jsonb_build_object('ok', true);
end $$;

-- ---------- admin views that joined tables (counter orders have none) ----------
create or replace function admin_orders(p_slug text, p_pin text, p_days integer default 1, p_status text default null) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare v_chk jsonb; v_rest uuid; v_from timestamptz; v_days integer := greatest(1, least(coalesce(p_days, 1), 90));
begin
  v_chk := admin_check(p_slug, p_pin);
  if v_chk ? 'error' then return v_chk; end if;
  v_rest := (v_chk->>'rest')::uuid;
  v_from := (date_trunc('day', now() at time zone 'Asia/Kolkata') - make_interval(days => v_days - 1)) at time zone 'Asia/Kolkata';
  return jsonb_build_object('orders', (select coalesce(jsonb_agg(r order by r."createdAt" desc), '[]'::jsonb) from (
    select o.id, o.order_number as number, o.status, coalesce(t.label, o.ref_label, 'Counter') as "table", o.channel,
           o.customer_name as customer, o.guest_count as guests, o.notes,
           o.subtotal_paise as "subtotalPaise", o.tax_paise as "taxPaise", o.total_paise as "totalPaise", o.created_at as "createdAt",
           (select coalesce(jsonb_agg(jsonb_build_object('name', i.name, 'qty', i.qty, 'unitPaise', i.unit_price_paise, 'notes', i.notes,
                     'modifiers', i.modifiers, 'voided', i.voided_at is not null, 'comp', i.is_comp) order by i.name), '[]'::jsonb)
              from order_items i where i.order_id = o.id) as items
      from orders o left join dining_tables t on t.id = o.table_id
     where o.restaurant_id = v_rest and o.created_at >= v_from and (p_status is null or o.status::text = p_status)
     order by o.created_at desc limit 300) r));
end $$;

do $$
declare d text;
begin
  d := pg_get_functiondef('admin_insights(text, text, integer)'::regprocedure);
  d := replace(d, 'from orders o join dining_tables t on t.id = o.table_id', 'from orders o left join dining_tables t on t.id = o.table_id');
  d := replace(d, 't.label as "table"', 'coalesce(t.label, o.ref_label, ''Counter'') as "table"');
  execute d;
end $$;

-- admin_check keeps working (owner/manager personal PINs or the shared admin PIN). Owner-only: PIN changes.
create or replace function admin_set_pin(p_slug text, p_pin text, p_role text, p_new_pin text) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare v_chk jsonb; v_rest uuid;
begin
  v_chk := staff_gate(p_slug, p_pin, 'admin', 'owner');
  if v_chk ? 'error' then return v_chk; end if;
  v_rest := (v_chk->>'rest')::uuid;
  if p_role not in ('kitchen', 'attendant', 'cashier', 'admin') then return jsonb_build_object('error', 'Unknown role.'); end if;
  if p_new_pin !~ '^[0-9]{4,8}$' then return jsonb_build_object('error', 'PIN must be 4 to 8 digits.'); end if;
  if exists (select 1 from staff_members where restaurant_id = v_rest and is_active and pin_lookup = pin_lookup_of(v_rest, p_new_pin)) then
    return jsonb_build_object('error', 'Someone already uses that PIN. Pick another.');
  end if;
  insert into staff_pins (restaurant_id, role, pin_hash) values (v_rest, p_role, crypt(p_new_pin, gen_salt('bf')))
  on conflict (restaurant_id, role) do update set pin_hash = excluded.pin_hash;
  perform audit(v_chk, 'set_shared_pin', p_role, null);
  return jsonb_build_object('ok', true);
end $$;
alter table staff_pins drop constraint if exists staff_pins_role_check;
alter table staff_pins add constraint staff_pins_role_check check (role in ('kitchen', 'attendant', 'cashier', 'admin'));

-- Staff accounts (owner only).
create or replace function admin_staff(p_slug text, p_pin text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_chk jsonb;
begin
  v_chk := staff_gate(p_slug, p_pin, 'admin', 'owner');
  if v_chk ? 'error' then return v_chk; end if;
  return jsonb_build_object(
    'members', (select coalesce(jsonb_agg(jsonb_build_object('id', id, 'name', name, 'role', role, 'active', is_active, 'createdAt', created_at)
                 order by is_active desc, role, name), '[]'::jsonb) from staff_members where restaurant_id = (v_chk->>'rest')::uuid),
    'sharedPins', (select coalesce(jsonb_agg(role order by role), '[]'::jsonb) from staff_pins where restaurant_id = (v_chk->>'rest')::uuid));
end $$;

-- {id?, name, role, pin?, active?}: pin is required for a new person; leave it out to keep the current one.
create or replace function admin_save_staff(p_slug text, p_pin text, p_member jsonb) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare v_chk jsonb; v_rest uuid; v_name text := btrim(coalesce(p_member->>'name', '')); v_role text := p_member->>'role';
  v_new text := nullif(p_member->>'pin', ''); v_lookup text; v_id uuid := nullif(p_member->>'id', '')::uuid; v_hash text; r record;
begin
  v_chk := staff_gate(p_slug, p_pin, 'admin', 'owner');
  if v_chk ? 'error' then return v_chk; end if;
  v_rest := (v_chk->>'rest')::uuid;
  if v_name = '' or length(v_name) > 40 then return jsonb_build_object('error', 'Enter a name.'); end if;
  if v_role not in ('owner', 'manager', 'cashier', 'captain', 'kitchen') then return jsonb_build_object('error', 'Pick a role.'); end if;
  if v_id is null and v_new is null then return jsonb_build_object('error', 'Set a PIN for the new person.'); end if;
  if v_new is not null then
    if v_new !~ '^[0-9]{4,8}$' then return jsonb_build_object('error', 'PIN must be 4 to 8 digits.'); end if;
    v_lookup := pin_lookup_of(v_rest, v_new);
    if exists (select 1 from staff_members where restaurant_id = v_rest and is_active and pin_lookup = v_lookup and id is distinct from v_id) then
      return jsonb_build_object('error', 'Someone already uses that PIN. Pick another.');
    end if;
    for r in select pin_hash from staff_pins where restaurant_id = v_rest loop
      if crypt(v_new, r.pin_hash) = r.pin_hash then return jsonb_build_object('error', 'That PIN is a shared screen PIN. Pick another.'); end if;
    end loop;
  end if;
  if v_id is null then
    insert into staff_members (restaurant_id, name, role, pin_lookup) values (v_rest, v_name, v_role, v_lookup) returning id into v_id;
    perform audit(v_chk, 'add_staff', v_name, jsonb_build_object('role', v_role));
  else
    update staff_members set name = v_name, role = v_role, pin_lookup = coalesce(v_lookup, pin_lookup),
           is_active = coalesce((p_member->>'active')::boolean, is_active)
     where id = v_id and restaurant_id = v_rest;
    if not found then return jsonb_build_object('error', 'Person not found.'); end if;
    perform audit(v_chk, 'edit_staff', v_name, jsonb_build_object('role', v_role, 'active', p_member->'active', 'pinChanged', v_new is not null));
  end if;
  if not exists (select 1 from staff_members where restaurant_id = v_rest and is_active and role = 'owner')
     and not exists (select 1 from staff_pins where restaurant_id = v_rest and role = 'admin') then
    raise exception 'Keep at least one active owner.';
  end if;
  return jsonb_build_object('ok', true, 'id', v_id);
end $$;

-- ---------- grants ----------
do $$
declare f text;
begin
  foreach f in array array[
    'next_invoice_no(uuid)', 'pin_lookup_of(uuid, text)', 'audit(jsonb, text, text, jsonb)', 'staff_gate(text, text, text, text)',
    'price_cart(uuid, jsonb)', 'insert_order(uuid, uuid, uuid, uuid, text, integer, text, text, text, jsonb, text, text)',
    'check_bill(uuid)', 'close_if_done(uuid)', 'finalize_check(uuid, text)', 'upsert_customer(uuid, text, text)', 'open_check(uuid, jsonb, text)',
    'pos_money_gate(text, text, text, uuid)', 'order_json(orders)']
  loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
  end loop;
  foreach f in array array[
    'staff_board(text, text, text)', 'staff_mark_printed(text, text, text, uuid[])', 'staff_set_status(text, text, text, uuid, order_status)',
    'staff_close_session(text, text, text, uuid, text)',
    'pos_menu(text, text, text)', 'pos_place_order(text, text, text, jsonb, jsonb, text, text)', 'pos_checks(text, text, text)',
    'pos_check(text, text, text, uuid)', 'pos_void_item(text, text, text, uuid, text, boolean)',
    'pos_set_discount(text, text, text, uuid, text, integer, text)', 'pos_set_service(text, text, text, uuid, boolean)',
    'pos_set_customer(text, text, text, uuid, text, text)', 'pos_add_payment(text, text, text, uuid, text, integer, text)',
    'pos_remove_payment(text, text, text, uuid, text)', 'pos_settle(text, text, text, uuid)', 'pos_close_check(text, text, text, uuid, text)',
    'pos_transfer(text, text, text, uuid, uuid)', 'pos_merge(text, text, text, uuid, uuid)',
    'get_session(text, text, uuid, uuid, uuid)', 'guest_paid_claim(uuid, uuid, uuid, text)',
    'admin_orders(text, text, integer, text)', 'admin_set_pin(text, text, text, text)', 'admin_staff(text, text)', 'admin_save_staff(text, text, jsonb)']
  loop
    execute format('revoke all on function %s from public', f);
    execute format('grant execute on function %s to anon, authenticated', f);
  end loop;
end $$;
revoke all on function staff_check(text, text, text) from public, anon, authenticated;
