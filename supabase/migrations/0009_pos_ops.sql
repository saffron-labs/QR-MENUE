-- Running the restaurant day to day: day-end close and cash drawer, reservations and waitlist, customers,
-- suppliers and purchase bills, reports, billing settings, delivery-app intake, and self-serve signup with a
-- Saffron Labs platform console. Business days are Asia/Kolkata calendar days.

create or replace function ist_day(t timestamptz) returns date language sql immutable as $$ select (t at time zone 'Asia/Kolkata')::date $$;
create or replace function ist_start(d date) returns timestamptz language sql immutable as $$ select d::timestamp at time zone 'Asia/Kolkata' $$;

-- ---------- cash drawer + day close ----------
create table if not exists cash_movements (
  id uuid primary key default gen_random_uuid(),
  restaurant_id uuid not null references restaurants(id) on delete cascade,
  kind text not null check (kind in ('float', 'in', 'out')),
  amount_paise integer not null check (amount_paise > 0),
  note text,
  staff_name text,
  created_at timestamptz not null default now()
);
create index if not exists cash_movements_rest_time on cash_movements (restaurant_id, created_at);
alter table cash_movements enable row level security;

create table if not exists day_closes (
  id uuid primary key default gen_random_uuid(),
  restaurant_id uuid not null references restaurants(id) on delete cascade,
  business_date date not null,
  expected_cash_paise bigint not null,
  counted_cash_paise bigint not null,
  summary jsonb not null,
  note text,
  closed_by text,
  closed_at timestamptz not null default now(),
  unique (restaurant_id, business_date)
);
alter table day_closes enable row level security;

create or replace function day_summary(p_rest uuid, p_day date) returns jsonb
language plpgsql security definer stable set search_path = public as $$
declare v_from timestamptz := ist_start(p_day); v_to timestamptz := ist_start(p_day + 1); v_float bigint; v_in bigint; v_out bigint; v_cash bigint;
begin
  select coalesce(sum(amount_paise) filter (where kind = 'float'), 0), coalesce(sum(amount_paise) filter (where kind = 'in'), 0),
         coalesce(sum(amount_paise) filter (where kind = 'out'), 0)
    into v_float, v_in, v_out from cash_movements where restaurant_id = p_rest and created_at >= v_from and created_at < v_to;
  select coalesce(sum(amount_paise), 0) into v_cash from payments
   where restaurant_id = p_rest and method = 'cash' and voided_at is null and created_at >= v_from and created_at < v_to;
  return jsonb_build_object(
    'date', p_day,
    'bills', (select jsonb_build_object(
        'count', count(*), 'itemsPaise', coalesce(sum((bill_snapshot->>'itemsPaise')::bigint), 0),
        'discountPaise', coalesce(sum((bill_snapshot->>'discountPaise')::bigint), 0),
        'serviceChargePaise', coalesce(sum((bill_snapshot->>'serviceChargePaise')::bigint), 0),
        'taxablePaise', coalesce(sum((bill_snapshot->>'taxablePaise')::bigint), 0),
        'cgstPaise', coalesce(sum((bill_snapshot->>'cgstPaise')::bigint), 0), 'sgstPaise', coalesce(sum((bill_snapshot->>'sgstPaise')::bigint), 0),
        'roundOffPaise', coalesce(sum((bill_snapshot->>'roundOffPaise')::bigint), 0),
        'totalPaise', coalesce(sum((bill_snapshot->>'totalPaise')::bigint), 0),
        'firstInvoice', min(invoice_no), 'lastInvoice', max(invoice_no))
      from table_sessions where restaurant_id = p_rest and settled_at >= v_from and settled_at < v_to),
    'byChannel', (select coalesce(jsonb_agg(jsonb_build_object('channel', ch, 'bills', n, 'totalPaise', amt) order by amt desc), '[]'::jsonb) from (
        select case when kind = 'table' then 'dine_in' else channel end ch, count(*) n, sum((bill_snapshot->>'totalPaise')::bigint) amt
          from table_sessions where restaurant_id = p_rest and settled_at >= v_from and settled_at < v_to group by 1) x),
    'payments', (select coalesce(jsonb_agg(jsonb_build_object('method', method, 'count', n, 'amountPaise', amt) order by amt desc), '[]'::jsonb) from (
        select method, count(*) n, sum(amount_paise) amt from payments
         where restaurant_id = p_rest and voided_at is null and created_at >= v_from and created_at < v_to group by 1) x),
    'voids', (select jsonb_build_object('count', count(*), 'amountPaise', coalesce(sum(i.qty * i.unit_price_paise), 0))
      from order_items i join orders o on o.id = i.order_id where o.restaurant_id = p_rest and (i.voided_at >= v_from and i.voided_at < v_to)),
    'comps', (select jsonb_build_object('count', count(*), 'amountPaise', coalesce(sum(i.qty * i.unit_price_paise), 0))
      from order_items i join orders o on o.id = i.order_id where o.restaurant_id = p_rest and i.is_comp and o.created_at >= v_from and o.created_at < v_to),
    'cancelledOrders', (select count(*) from orders where restaurant_id = p_rest and status = 'cancelled' and created_at >= v_from and created_at < v_to),
    'unpaidWalkouts', (select count(*) from table_sessions where restaurant_id = p_rest and close_reason = 'left_unpaid' and closed_at >= v_from and closed_at < v_to),
    'openChecks', (select count(*) from table_sessions where restaurant_id = p_rest and status = 'open'),
    'unsettledWithItems', (select count(*) from table_sessions s where s.restaurant_id = p_rest and s.status = 'open' and s.settled_at is null
                             and exists (select 1 from orders o where o.session_id = s.id and o.status <> 'cancelled')),
    'cash', jsonb_build_object('floatPaise', v_float, 'cashSalesPaise', v_cash, 'payInPaise', v_in, 'payOutPaise', v_out,
                               'expectedPaise', v_float + v_cash + v_in - v_out),
    'cashMoves', (select coalesce(jsonb_agg(jsonb_build_object('kind', kind, 'amountPaise', amount_paise, 'note', note, 'staff', staff_name, 'at', created_at) order by created_at), '[]'::jsonb)
                  from cash_movements where restaurant_id = p_rest and created_at >= v_from and created_at < v_to),
    'closed', (select jsonb_build_object('countedPaise', counted_cash_paise, 'expectedPaise', expected_cash_paise, 'by', closed_by, 'at', closed_at, 'note', note)
               from day_closes where restaurant_id = p_rest and business_date = p_day)
  );
end $$;

create or replace function pos_day(p_slug text, p_pin text, p_role text, p_day date default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_chk jsonb;
begin
  v_chk := staff_gate(p_slug, p_pin, p_role, 'money');
  if v_chk ? 'error' then return v_chk; end if;
  return day_summary((v_chk->>'rest')::uuid, coalesce(p_day, ist_day(now())));
end $$;

create or replace function pos_cash_move(p_slug text, p_pin text, p_role text, p_kind text, p_amount integer, p_note text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_chk jsonb;
begin
  v_chk := staff_gate(p_slug, p_pin, p_role, 'money');
  if v_chk ? 'error' then return v_chk; end if;
  if p_kind not in ('float', 'in', 'out') then return jsonb_build_object('error', 'Pick opening cash, cash in or cash out.'); end if;
  if p_amount is null or p_amount <= 0 then return jsonb_build_object('error', 'Enter an amount.'); end if;
  if p_kind = 'out' and nullif(btrim(coalesce(p_note, '')), '') is null then return jsonb_build_object('error', 'Say what the cash was for.'); end if;
  insert into cash_movements (restaurant_id, kind, amount_paise, note, staff_name)
  values ((v_chk->>'rest')::uuid, p_kind, p_amount, nullif(left(btrim(coalesce(p_note, '')), 120), ''), v_chk->>'staffName');
  perform audit(v_chk, 'cash_' || p_kind, null, jsonb_build_object('amountPaise', p_amount, 'note', p_note));
  return day_summary((v_chk->>'rest')::uuid, ist_day(now()));
end $$;

create or replace function pos_close_day(p_slug text, p_pin text, p_role text, p_counted integer, p_note text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_chk jsonb; v_rest uuid; v_day date := ist_day(now()); v_sum jsonb;
begin
  v_chk := staff_gate(p_slug, p_pin, p_role, 'money');
  if v_chk ? 'error' then return v_chk; end if;
  v_rest := (v_chk->>'rest')::uuid;
  if p_counted is null or p_counted < 0 then return jsonb_build_object('error', 'Enter the cash you counted.'); end if;
  v_sum := day_summary(v_rest, v_day);
  if (v_sum->>'unsettledWithItems')::int > 0 then
    return jsonb_build_object('error', (v_sum->>'unsettledWithItems') || ' bill(s) are still open. Settle or close them first.');
  end if;
  insert into day_closes (restaurant_id, business_date, expected_cash_paise, counted_cash_paise, summary, note, closed_by)
  values (v_rest, v_day, (v_sum#>>'{cash,expectedPaise}')::bigint, p_counted, v_sum, nullif(left(btrim(coalesce(p_note, '')), 200), ''), v_chk->>'staffName')
  on conflict (restaurant_id, business_date) do update set expected_cash_paise = excluded.expected_cash_paise, counted_cash_paise = excluded.counted_cash_paise,
     summary = excluded.summary, note = excluded.note, closed_by = excluded.closed_by, closed_at = now();
  perform audit(v_chk, 'close_day', v_day::text, jsonb_build_object('countedPaise', p_counted, 'expectedPaise', v_sum#>'{cash,expectedPaise}'));
  return day_summary(v_rest, v_day);
end $$;

-- ---------- reservations + waitlist ----------
create table if not exists reservations (
  id uuid primary key default gen_random_uuid(),
  restaurant_id uuid not null references restaurants(id) on delete cascade,
  name text not null check (length(btrim(name)) between 1 and 60),
  phone text,
  party_size integer not null check (party_size between 1 and 50),
  reserved_for timestamptz not null,
  status text not null default 'booked' check (status in ('booked', 'waiting', 'seated', 'cancelled', 'no_show')),
  table_id uuid references dining_tables(id) on delete set null,
  session_id uuid references table_sessions(id) on delete set null,
  notes text,
  created_by text,
  created_at timestamptz not null default now()
);
create index if not exists reservations_rest_time on reservations (restaurant_id, reserved_for);
alter table reservations enable row level security;

create or replace function pos_reservations(p_slug text, p_pin text, p_role text, p_day date default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_chk jsonb; v_rest uuid; v_day date;
begin
  v_chk := staff_gate(p_slug, p_pin, p_role, 'order');
  if v_chk ? 'error' then return v_chk; end if;
  v_rest := (v_chk->>'rest')::uuid; v_day := coalesce(p_day, ist_day(now()));
  return jsonb_build_object('day', v_day, 'items', (select coalesce(jsonb_agg(jsonb_build_object(
      'id', r.id, 'name', r.name, 'phone', r.phone, 'partySize', r.party_size, 'at', r.reserved_for, 'status', r.status,
      'tableId', r.table_id, 'table', t.label, 'notes', r.notes, 'createdAt', r.created_at,
      'waitMin', case when r.status = 'waiting' then (extract(epoch from now() - r.created_at) / 60)::int end
    ) order by (r.status = 'waiting') desc, r.reserved_for), '[]'::jsonb)
    from reservations r left join dining_tables t on t.id = r.table_id
    where r.restaurant_id = v_rest
      and ((r.status = 'waiting') or (r.reserved_for >= ist_start(v_day) and r.reserved_for < ist_start(v_day + 1)))));
end $$;

-- {id?, name, phone?, partySize, at? (omit for walk-in waitlist), tableId?, notes?}
create or replace function pos_save_reservation(p_slug text, p_pin text, p_role text, p_r jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_chk jsonb; v_rest uuid; v_id uuid := nullif(p_r->>'id', '')::uuid; v_at timestamptz := nullif(p_r->>'at', '')::timestamptz;
  v_table uuid := nullif(p_r->>'tableId', '')::uuid; v_phone text := nullif(right(regexp_replace(coalesce(p_r->>'phone', ''), '\D', '', 'g'), 10), '');
begin
  v_chk := staff_gate(p_slug, p_pin, p_role, 'order');
  if v_chk ? 'error' then return v_chk; end if;
  v_rest := (v_chk->>'rest')::uuid;
  if btrim(coalesce(p_r->>'name', '')) = '' then return jsonb_build_object('error', 'Enter a name.'); end if;
  if coalesce((p_r->>'partySize')::int, 0) not between 1 and 50 then return jsonb_build_object('error', 'Enter how many people.'); end if;
  if v_table is not null and not exists (select 1 from dining_tables where id = v_table and restaurant_id = v_rest) then v_table := null; end if;
  if v_id is null then
    insert into reservations (restaurant_id, name, phone, party_size, reserved_for, status, table_id, notes, created_by)
    values (v_rest, left(btrim(p_r->>'name'), 60), v_phone, (p_r->>'partySize')::int, coalesce(v_at, now()),
            case when v_at is null then 'waiting' else 'booked' end, v_table, nullif(left(btrim(coalesce(p_r->>'notes', '')), 200), ''), v_chk->>'staffName')
    returning id into v_id;
  else
    update reservations set name = left(btrim(p_r->>'name'), 60), phone = v_phone, party_size = (p_r->>'partySize')::int,
           reserved_for = coalesce(v_at, reserved_for), table_id = v_table, notes = nullif(left(btrim(coalesce(p_r->>'notes', '')), 200), '')
     where id = v_id and restaurant_id = v_rest;
  end if;
  return jsonb_build_object('ok', true, 'id', v_id);
end $$;

-- status: seated (opens the table's check), cancelled, no_show, booked/waiting (undo).
create or replace function pos_reservation_status(p_slug text, p_pin text, p_role text, p_id uuid, p_status text, p_table_id uuid default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_chk jsonb; v_rest uuid; r reservations%rowtype; v_sid uuid;
begin
  v_chk := staff_gate(p_slug, p_pin, p_role, 'order');
  if v_chk ? 'error' then return v_chk; end if;
  v_rest := (v_chk->>'rest')::uuid;
  select * into r from reservations where id = p_id and restaurant_id = v_rest;
  if not found then return jsonb_build_object('error', 'Booking not found.'); end if;
  if p_status = 'seated' then
    if coalesce(p_table_id, r.table_id) is null then return jsonb_build_object('error', 'Pick a table to seat them at.'); end if;
    if exists (select 1 from table_sessions where table_id = coalesce(p_table_id, r.table_id) and status = 'open') then
      return jsonb_build_object('error', 'That table is in use.');
    end if;
    v_sid := open_check(v_rest, jsonb_build_object('kind', 'table', 'tableId', coalesce(p_table_id, r.table_id), 'partySize', r.party_size,
                                                   'customerName', r.name, 'customerPhone', r.phone), v_chk->>'staffName');
    update reservations set status = 'seated', table_id = coalesce(p_table_id, r.table_id), session_id = v_sid where id = r.id;
    return jsonb_build_object('ok', true, 'sessionId', v_sid);
  elsif p_status in ('cancelled', 'no_show', 'booked', 'waiting') then
    update reservations set status = p_status where id = r.id;
    return jsonb_build_object('ok', true);
  end if;
  return jsonb_build_object('error', 'Unknown status.');
end $$;

-- Phone lookup at the counter.
create or replace function pos_find_customer(p_slug text, p_pin text, p_role text, p_phone text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_chk jsonb; v_phone text := right(regexp_replace(coalesce(p_phone, ''), '\D', '', 'g'), 10);
begin
  v_chk := staff_gate(p_slug, p_pin, p_role, 'order');
  if v_chk ? 'error' then return v_chk; end if;
  return jsonb_build_object('customer', (select jsonb_build_object('id', id, 'name', name, 'phone', phone, 'points', points, 'visits', visits,
            'spentPaise', spent_paise, 'lastVisitAt', last_visit_at) from customers where restaurant_id = (v_chk->>'rest')::uuid and phone = v_phone));
end $$;

-- ---------- admin: customers ----------
create or replace function admin_customers(p_slug text, p_pin text, p_q text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_chk jsonb; v_q text := nullif(btrim(coalesce(p_q, '')), '');
begin
  v_chk := admin_check(p_slug, p_pin);
  if v_chk ? 'error' then return v_chk; end if;
  return jsonb_build_object(
    'totals', (select jsonb_build_object('customers', count(*), 'repeat', count(*) filter (where visits > 1), 'points', coalesce(sum(points), 0))
               from customers where restaurant_id = (v_chk->>'rest')::uuid),
    'customers', (select coalesce(jsonb_agg(c), '[]'::jsonb) from (
      select id, name, phone, points, visits, spent_paise as "spentPaise", last_visit_at as "lastVisitAt", created_at as "createdAt"
        from customers where restaurant_id = (v_chk->>'rest')::uuid
         and (v_q is null or phone like '%' || v_q || '%' or name ilike '%' || v_q || '%')
       order by last_visit_at desc nulls last limit 200) c));
end $$;

-- ---------- billing settings ----------
create or replace function admin_billing(p_slug text, p_pin text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_chk jsonb;
begin
  v_chk := admin_check(p_slug, p_pin);
  if v_chk ? 'error' then return v_chk; end if;
  return (select jsonb_build_object('name', name, 'legalName', legal_name, 'address', address, 'phone', phone, 'gstin', gstin, 'fssai', fssai,
      'gstRateBp', gst_rate_bp, 'serviceChargeBp', service_charge_bp, 'roundOff', round_off, 'invoicePrefix', invoice_prefix,
      'billFooter', bill_footer, 'printWidth', print_width, 'upiVpa', upi_vpa, 'upiPayee', upi_payee,
      'loyaltyEarnBp', loyalty_earn_bp, 'loyaltyPointPaise', loyalty_point_paise, 'plan', plan, 'trialEndsAt', trial_ends_at,
      'canEdit', staff_can(v_chk, 'owner'))
    from restaurants where id = (v_chk->>'rest')::uuid);
end $$;

create or replace function admin_save_billing(p_slug text, p_pin text, p_s jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_chk jsonb; v_gstin text := upper(nullif(btrim(coalesce(p_s->>'gstin', '')), '')); v_vpa text := nullif(btrim(coalesce(p_s->>'upiVpa', '')), '');
begin
  v_chk := staff_gate(p_slug, p_pin, 'admin', 'owner');
  if v_chk ? 'error' then return v_chk; end if;
  if v_gstin is not null and v_gstin !~ '^[0-9]{2}[A-Z0-9]{10}[0-9A-Z]Z[0-9A-Z]$' then return jsonb_build_object('error', 'That GSTIN does not look right (15 characters).'); end if;
  if v_vpa is not null and v_vpa !~ '^[A-Za-z0-9._-]{2,200}@[A-Za-z]{2,64}$' then return jsonb_build_object('error', 'Enter a UPI ID like shopname@okaxis.'); end if;
  if coalesce((p_s->>'gstRateBp')::int, -1) not in (0, 500, 1200, 1800, 2800) then return jsonb_build_object('error', 'Pick a GST rate.'); end if;
  if coalesce((p_s->>'serviceChargeBp')::int, -1) not between 0 and 2000 then return jsonb_build_object('error', 'Service charge must be 0-20%.'); end if;
  update restaurants set
    name = coalesce(nullif(left(btrim(coalesce(p_s->>'name', '')), 80), ''), name),
    legal_name = nullif(left(btrim(coalesce(p_s->>'legalName', '')), 120), ''),
    address = nullif(left(btrim(coalesce(p_s->>'address', '')), 200), ''),
    phone = nullif(left(btrim(coalesce(p_s->>'phone', '')), 30), ''),
    gstin = v_gstin, fssai = nullif(left(btrim(coalesce(p_s->>'fssai', '')), 20), ''),
    gst_rate_bp = (p_s->>'gstRateBp')::int, service_charge_bp = (p_s->>'serviceChargeBp')::int,
    round_off = coalesce((p_s->>'roundOff')::boolean, true),
    invoice_prefix = coalesce(nullif(upper(regexp_replace(coalesce(p_s->>'invoicePrefix', ''), '[^A-Za-z0-9-]', '', 'g')), ''), 'INV'),
    bill_footer = nullif(left(btrim(coalesce(p_s->>'billFooter', '')), 200), ''),
    print_width = case when p_s->>'printWidth' = '58' then '58' else '80' end,
    upi_vpa = v_vpa, upi_payee = nullif(left(btrim(coalesce(p_s->>'upiPayee', '')), 60), ''),
    loyalty_earn_bp = greatest(0, least(2000, coalesce((p_s->>'loyaltyEarnBp')::int, 0))),
    loyalty_point_paise = greatest(1, least(10000, coalesce((p_s->>'loyaltyPointPaise')::int, 100)))
  where id = (v_chk->>'rest')::uuid;
  perform audit(v_chk, 'billing_settings', null, p_s);
  return jsonb_build_object('ok', true);
end $$;

create or replace function admin_set_item_gst(p_slug text, p_pin text, p_item_id uuid, p_rate integer) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_chk jsonb;
begin
  v_chk := admin_check(p_slug, p_pin);
  if v_chk ? 'error' then return v_chk; end if;
  if p_rate is not null and p_rate not in (0, 500, 1200, 1800, 2800) then return jsonb_build_object('error', 'Pick a GST rate.'); end if;
  update menu_items set gst_rate_bp = p_rate where id = p_item_id and restaurant_id = (v_chk->>'rest')::uuid;
  return jsonb_build_object('ok', true);
end $$;

-- admin_menu also returns each dish's GST rate (null = restaurant rate).
do $$
declare d text;
begin
  d := pg_get_functiondef('admin_menu(text, text)'::regprocedure);
  d := replace(d, '''imageUrl'', m.image_url)', '''imageUrl'', m.image_url, ''gstRateBp'', m.gst_rate_bp)');
  execute d;
end $$;

-- ---------- suppliers + purchase bills ----------
create table if not exists suppliers (
  id uuid primary key default gen_random_uuid(),
  restaurant_id uuid not null references restaurants(id) on delete cascade,
  name text not null check (length(btrim(name)) between 1 and 80),
  phone text,
  gstin text,
  notes text,
  is_active boolean not null default true,
  created_at timestamptz not null default now()
);
alter table suppliers enable row level security;

create table if not exists purchases (
  id uuid primary key default gen_random_uuid(),
  restaurant_id uuid not null references restaurants(id) on delete cascade,
  supplier_id uuid references suppliers(id) on delete set null,
  bill_no text,
  bill_date date not null,
  total_paise bigint not null default 0,
  paid boolean not null default false,
  notes text,
  created_by text,
  created_at timestamptz not null default now()
);
create index if not exists purchases_rest_date on purchases (restaurant_id, bill_date desc);
alter table purchases enable row level security;

create table if not exists purchase_lines (
  purchase_id uuid not null references purchases(id) on delete cascade,
  inventory_item_id uuid not null references inventory_items(id) on delete cascade,
  qty numeric(12, 3) not null check (qty > 0),
  amount_paise integer not null check (amount_paise >= 0),
  primary key (purchase_id, inventory_item_id)
);
alter table purchase_lines enable row level security;

create or replace function admin_suppliers(p_slug text, p_pin text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_chk jsonb; v_rest uuid;
begin
  v_chk := admin_check(p_slug, p_pin);
  if v_chk ? 'error' then return v_chk; end if;
  v_rest := (v_chk->>'rest')::uuid;
  return jsonb_build_object(
    'suppliers', (select coalesce(jsonb_agg(jsonb_build_object('id', s.id, 'name', s.name, 'phone', s.phone, 'gstin', s.gstin, 'notes', s.notes,
        'unpaidPaise', coalesce((select sum(total_paise) from purchases p where p.supplier_id = s.id and not p.paid), 0),
        'monthPaise', coalesce((select sum(total_paise) from purchases p where p.supplier_id = s.id and p.bill_date >= ist_day(now()) - 30), 0))
      order by s.name), '[]'::jsonb) from suppliers s where s.restaurant_id = v_rest and s.is_active),
    'purchases', (select coalesce(jsonb_agg(x order by x."billDate" desc, x."createdAt" desc), '[]'::jsonb) from (
      select p.id, p.bill_no as "billNo", p.bill_date as "billDate", p.total_paise as "totalPaise", p.paid, p.notes, s.name as supplier,
             p.created_at as "createdAt", p.created_by as "createdBy",
             (select coalesce(jsonb_agg(jsonb_build_object('item', i.name, 'unit', i.unit, 'qty', l.qty, 'amountPaise', l.amount_paise)), '[]'::jsonb)
                from purchase_lines l join inventory_items i on i.id = l.inventory_item_id where l.purchase_id = p.id) as lines
        from purchases p left join suppliers s on s.id = p.supplier_id
       where p.restaurant_id = v_rest order by p.bill_date desc limit 100) x),
    'items', (select coalesce(jsonb_agg(jsonb_build_object('id', id, 'name', name, 'unit', unit, 'costPaise', cost_paise) order by name), '[]'::jsonb)
              from inventory_items where restaurant_id = v_rest and is_active));
end $$;

create or replace function admin_save_supplier(p_slug text, p_pin text, p_s jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_chk jsonb; v_id uuid := nullif(p_s->>'id', '')::uuid;
begin
  v_chk := staff_gate(p_slug, p_pin, 'admin', 'manage');
  if v_chk ? 'error' then return v_chk; end if;
  if btrim(coalesce(p_s->>'name', '')) = '' then return jsonb_build_object('error', 'Enter the supplier''s name.'); end if;
  if v_id is null then
    insert into suppliers (restaurant_id, name, phone, gstin, notes)
    values ((v_chk->>'rest')::uuid, left(btrim(p_s->>'name'), 80), nullif(btrim(coalesce(p_s->>'phone', '')), ''),
            nullif(upper(btrim(coalesce(p_s->>'gstin', ''))), ''), nullif(left(btrim(coalesce(p_s->>'notes', '')), 200), '')) returning id into v_id;
  else
    update suppliers set name = left(btrim(p_s->>'name'), 80), phone = nullif(btrim(coalesce(p_s->>'phone', '')), ''),
           gstin = nullif(upper(btrim(coalesce(p_s->>'gstin', ''))), ''), notes = nullif(left(btrim(coalesce(p_s->>'notes', '')), 200), ''),
           is_active = coalesce((p_s->>'active')::boolean, is_active)
     where id = v_id and restaurant_id = (v_chk->>'rest')::uuid;
  end if;
  return jsonb_build_object('ok', true, 'id', v_id);
end $$;

-- {supplierId?, billNo?, billDate, paid?, notes?, lines: [{itemId, qty, amountPaise}]} - stock goes up, item cost becomes the latest per-unit price.
create or replace function admin_save_purchase(p_slug text, p_pin text, p_p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_chk jsonb; v_rest uuid; v_id uuid; l jsonb; v_item inventory_items%rowtype; v_qty numeric; v_amt integer; v_total bigint := 0;
begin
  v_chk := staff_gate(p_slug, p_pin, 'admin', 'manage');
  if v_chk ? 'error' then return v_chk; end if;
  v_rest := (v_chk->>'rest')::uuid;
  if jsonb_typeof(p_p->'lines') <> 'array' or jsonb_array_length(p_p->'lines') = 0 then return jsonb_build_object('error', 'Add at least one item.'); end if;
  insert into purchases (restaurant_id, supplier_id, bill_no, bill_date, paid, notes, created_by)
  values (v_rest, (select id from suppliers where id = nullif(p_p->>'supplierId', '')::uuid and restaurant_id = v_rest),
          nullif(left(btrim(coalesce(p_p->>'billNo', '')), 40), ''), coalesce(nullif(p_p->>'billDate', '')::date, ist_day(now())),
          coalesce((p_p->>'paid')::boolean, false), nullif(left(btrim(coalesce(p_p->>'notes', '')), 200), ''), v_chk->>'staffName')
  returning id into v_id;
  for l in select * from jsonb_array_elements(p_p->'lines') loop
    select * into v_item from inventory_items where id = (l->>'itemId')::uuid and restaurant_id = v_rest and is_active;
    if not found then raise exception 'An item on the bill no longer exists.'; end if;
    v_qty := (l->>'qty')::numeric; v_amt := (l->>'amountPaise')::int;
    if v_qty is null or v_qty <= 0 or v_amt is null or v_amt < 0 then raise exception 'Check the quantity and amount for %.', v_item.name; end if;
    insert into purchase_lines (purchase_id, inventory_item_id, qty, amount_paise) values (v_id, v_item.id, v_qty, v_amt);
    update inventory_items set qty_on_hand = qty_on_hand + v_qty, cost_paise = round(v_amt / v_qty)::int, updated_at = now() where id = v_item.id;
    insert into stock_movements (restaurant_id, inventory_item_id, delta, reason, note, cost_paise)
    values (v_rest, v_item.id, v_qty, 'purchase', coalesce('Bill ' || nullif(btrim(coalesce(p_p->>'billNo', '')), ''), 'Purchase'), round(v_amt / v_qty)::int);
    v_total := v_total + v_amt;
  end loop;
  update purchases set total_paise = v_total where id = v_id;
  perform inv_reenable(v_rest);
  perform audit(v_chk, 'purchase', p_p->>'billNo', jsonb_build_object('totalPaise', v_total));
  return jsonb_build_object('ok', true, 'id', v_id);
end $$;

create or replace function admin_mark_purchase_paid(p_slug text, p_pin text, p_id uuid, p_paid boolean) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_chk jsonb;
begin
  v_chk := staff_gate(p_slug, p_pin, 'admin', 'manage');
  if v_chk ? 'error' then return v_chk; end if;
  update purchases set paid = coalesce(p_paid, true) where id = p_id and restaurant_id = (v_chk->>'rest')::uuid;
  return jsonb_build_object('ok', true);
end $$;

-- ---------- reports (from settled bills, so they match the invoices) ----------
create or replace function admin_report(p_slug text, p_pin text, p_from date, p_to date) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_chk jsonb; v_rest uuid; v_f timestamptz; v_t timestamptz;
begin
  v_chk := admin_check(p_slug, p_pin);
  if v_chk ? 'error' then return v_chk; end if;
  if p_from is null or p_to is null or p_to < p_from or p_to - p_from > 366 then return jsonb_build_object('error', 'Pick a date range of up to a year.'); end if;
  v_rest := (v_chk->>'rest')::uuid; v_f := ist_start(p_from); v_t := ist_start(p_to + 1);
  return jsonb_build_object(
    'from', p_from, 'to', p_to,
    'days', (select coalesce(jsonb_agg(x order by x.day), '[]'::jsonb) from (
      select ist_day(settled_at) as day, count(*) as bills,
             sum((bill_snapshot->>'itemsPaise')::bigint) as "itemsPaise", sum((bill_snapshot->>'discountPaise')::bigint) as "discountPaise",
             sum((bill_snapshot->>'serviceChargePaise')::bigint) as "serviceChargePaise", sum((bill_snapshot->>'taxablePaise')::bigint) as "taxablePaise",
             sum((bill_snapshot->>'cgstPaise')::bigint) as "cgstPaise", sum((bill_snapshot->>'sgstPaise')::bigint) as "sgstPaise",
             sum((bill_snapshot->>'roundOffPaise')::bigint) as "roundOffPaise", sum((bill_snapshot->>'totalPaise')::bigint) as "totalPaise"
        from table_sessions where restaurant_id = v_rest and settled_at >= v_f and settled_at < v_t group by 1) x),
    'gst', (select coalesce(jsonb_agg(x order by x."rateBp"), '[]'::jsonb) from (
      select (g->>'rateBp')::int as "rateBp", sum((g->>'taxablePaise')::bigint) as "taxablePaise",
             sum((g->>'cgstPaise')::bigint) as "cgstPaise", sum((g->>'sgstPaise')::bigint) as "sgstPaise"
        from table_sessions s cross join lateral jsonb_array_elements(s.bill_snapshot->'taxGroups') g
       where s.restaurant_id = v_rest and s.settled_at >= v_f and s.settled_at < v_t group by 1) x),
    'invoices', (select coalesce(jsonb_agg(x order by x."settledAt"), '[]'::jsonb) from (
      select s.invoice_no as "invoiceNo", s.settled_at as "settledAt", coalesce(t.label, s.label) as label, s.kind, s.channel,
             s.customer_name as customer, s.customer_phone as phone,
             (s.bill_snapshot->>'taxablePaise')::bigint as "taxablePaise", (s.bill_snapshot->>'cgstPaise')::bigint as "cgstPaise",
             (s.bill_snapshot->>'sgstPaise')::bigint as "sgstPaise", (s.bill_snapshot->>'discountPaise')::bigint as "discountPaise",
             (s.bill_snapshot->>'totalPaise')::bigint as "totalPaise", s.closed_by as "settledBy"
        from table_sessions s left join dining_tables t on t.id = s.table_id
       where s.restaurant_id = v_rest and s.settled_at >= v_f and s.settled_at < v_t limit 5000) x),
    'channels', (select coalesce(jsonb_agg(x order by x."totalPaise" desc), '[]'::jsonb) from (
      select case when kind = 'table' then 'dine_in' else channel end as channel, count(*) as bills, sum((bill_snapshot->>'totalPaise')::bigint) as "totalPaise"
        from table_sessions where restaurant_id = v_rest and settled_at >= v_f and settled_at < v_t group by 1) x),
    'payments', (select coalesce(jsonb_agg(x order by x."amountPaise" desc), '[]'::jsonb) from (
      select method, count(*) as count, sum(amount_paise) as "amountPaise" from payments
       where restaurant_id = v_rest and voided_at is null and created_at >= v_f and created_at < v_t group by 1) x),
    'items', (select coalesce(jsonb_agg(x order by x."amountPaise" desc), '[]'::jsonb) from (
      select (l->>'name') as name, sum((l->>'qty')::int) filter (where not (l->>'voided')::boolean and not (l->>'comp')::boolean) as qty,
             sum((l->>'amountPaise')::bigint) filter (where not (l->>'voided')::boolean and not (l->>'comp')::boolean) as "amountPaise",
             sum((l->>'qty')::int) filter (where (l->>'voided')::boolean) as voided, sum((l->>'qty')::int) filter (where (l->>'comp')::boolean) as comped
        from table_sessions s cross join lateral jsonb_array_elements(s.bill_snapshot->'lines') l
       where s.restaurant_id = v_rest and s.settled_at >= v_f and s.settled_at < v_t group by 1) x),
    'exceptions', (select coalesce(jsonb_agg(x order by x.at desc), '[]'::jsonb) from (
      select at, staff_name as staff, action, target, detail from audit_log
       where restaurant_id = v_rest and at >= v_f and at < v_t
         and action in ('void_item', 'comp_item', 'discount', 'refund', 'remove_payment', 'left_unpaid', 'cancel_order', 'cash_out', 'close_day')
       order by at desc limit 500) x),
    'purchases', (select jsonb_build_object('count', count(*), 'totalPaise', coalesce(sum(total_paise), 0), 'unpaidPaise', coalesce(sum(total_paise) filter (where not paid), 0))
                  from purchases where restaurant_id = v_rest and bill_date between p_from and p_to),
    'dayCloses', (select coalesce(jsonb_agg(jsonb_build_object('date', business_date, 'expectedPaise', expected_cash_paise, 'countedPaise', counted_cash_paise,
                    'by', closed_by) order by business_date), '[]'::jsonb) from day_closes where restaurant_id = v_rest and business_date between p_from and p_to));
end $$;

create or replace function admin_audit(p_slug text, p_pin text, p_limit integer default 200) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_chk jsonb;
begin
  v_chk := staff_gate(p_slug, p_pin, 'admin', 'owner');
  if v_chk ? 'error' then return v_chk; end if;
  return jsonb_build_object('entries', (select coalesce(jsonb_agg(x order by x.at desc), '[]'::jsonb) from (
    select at, staff_name as staff, action, target, detail from audit_log where restaurant_id = (v_chk->>'rest')::uuid
     order by at desc limit greatest(1, least(coalesce(p_limit, 200), 1000))) x));
end $$;

-- ---------- delivery apps and other integrations ----------
-- One secret per provider per restaurant. Orders arrive normalised (see src/lib/integrations) through ingest_external_order.
create table if not exists integrations (
  restaurant_id uuid not null references restaurants(id) on delete cascade,
  provider text not null check (provider in ('zomato', 'swiggy', 'other')),
  secret_hash text not null,
  enabled boolean not null default true,
  created_at timestamptz not null default now(),
  last_event_at timestamptz,
  events integer not null default 0,
  primary key (restaurant_id, provider)
);
alter table integrations enable row level security;

create or replace function admin_integrations(p_slug text, p_pin text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_chk jsonb;
begin
  v_chk := admin_check(p_slug, p_pin);
  if v_chk ? 'error' then return v_chk; end if;
  return jsonb_build_object('integrations', (select coalesce(jsonb_agg(jsonb_build_object('provider', provider, 'enabled', enabled, 'createdAt', created_at,
            'lastEventAt', last_event_at, 'events', events) order by provider), '[]'::jsonb) from integrations where restaurant_id = (v_chk->>'rest')::uuid));
end $$;

-- Returns the secret once; store it in the provider/middleware dashboard.
create or replace function admin_new_integration(p_slug text, p_pin text, p_provider text) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare v_chk jsonb; v_secret text := encode(gen_random_bytes(24), 'hex');
begin
  v_chk := staff_gate(p_slug, p_pin, 'admin', 'owner');
  if v_chk ? 'error' then return v_chk; end if;
  if p_provider not in ('zomato', 'swiggy', 'other') then return jsonb_build_object('error', 'Unknown provider.'); end if;
  insert into integrations (restaurant_id, provider, secret_hash) values ((v_chk->>'rest')::uuid, p_provider, crypt(v_secret, gen_salt('bf')))
  on conflict (restaurant_id, provider) do update set secret_hash = excluded.secret_hash, enabled = true;
  perform audit(v_chk, 'integration_key', p_provider, null);
  return jsonb_build_object('ok', true, 'secret', v_secret);
end $$;

create or replace function admin_toggle_integration(p_slug text, p_pin text, p_provider text, p_enabled boolean) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_chk jsonb;
begin
  v_chk := staff_gate(p_slug, p_pin, 'admin', 'owner');
  if v_chk ? 'error' then return v_chk; end if;
  update integrations set enabled = coalesce(p_enabled, false) where restaurant_id = (v_chk->>'rest')::uuid and provider = p_provider;
  return jsonb_build_object('ok', true);
end $$;

-- p_order: {externalId, kind: delivery|takeaway, customerName?, customerPhone?, address?, notes?,
--           items: [{itemId? | name, qty, optionIds?, notes?}], prepaid?: {amountPaise, reference}}
-- Idempotent on externalId. Items are matched by id, else by exact dish name.
create or replace function ingest_external_order(p_slug text, p_provider text, p_secret text, p_order jsonb) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare v_rest uuid; v_hash text; v_enabled boolean; v_sid uuid; v_lines jsonb := '[]'::jsonb; l jsonb; v_item uuid; v_res jsonb; v_ext text; s table_sessions%rowtype;
begin
  select r.id into v_rest from restaurants r where r.slug = p_slug and r.status = 'active';
  if v_rest is null then return jsonb_build_object('error', 'unknown_restaurant'); end if;
  select secret_hash, enabled into v_hash, v_enabled from integrations where restaurant_id = v_rest and provider = p_provider;
  if v_hash is null or crypt(coalesce(p_secret, ''), v_hash) <> v_hash then return jsonb_build_object('error', 'unauthorized'); end if;
  if not v_enabled then return jsonb_build_object('error', 'disabled'); end if;
  v_ext := nullif(left(btrim(coalesce(p_order->>'externalId', '')), 60), '');
  if v_ext is null then return jsonb_build_object('error', 'externalId is required'); end if;
  select * into s from table_sessions where restaurant_id = v_rest and channel = p_provider and external_ref = v_ext;
  if found then return jsonb_build_object('ok', true, 'duplicate', true, 'sessionId', s.id); end if;
  for l in select * from jsonb_array_elements(coalesce(p_order->'items', '[]'::jsonb)) loop
    v_item := coalesce((select id from menu_items where id = nullif(l->>'itemId', '')::uuid and restaurant_id = v_rest),
                       (select id from menu_items where restaurant_id = v_rest and lower(name) = lower(btrim(coalesce(l->>'name', ''))) limit 1));
    if v_item is null then return jsonb_build_object('error', 'unknown_item', 'name', l->>'name'); end if;
    v_lines := v_lines || jsonb_build_object('itemId', v_item, 'qty', l->'qty', 'optionIds', coalesce(l->'optionIds', '[]'::jsonb), 'notes', l->>'notes');
  end loop;
  v_sid := open_check(v_rest, jsonb_build_object('kind', case when p_order->>'kind' = 'takeaway' then 'takeaway' else 'online' end,
                        'channel', p_provider, 'externalRef', v_ext, 'customerName', p_order->>'customerName',
                        'customerPhone', p_order->>'customerPhone', 'address', p_order->>'address'), initcap(p_provider));
  select * into s from table_sessions where id = v_sid;
  v_res := insert_order(v_rest, null, v_sid, null, s.customer_name, 1, p_order->>'notes', p_provider, s.label, price_cart(v_rest, v_lines),
                        p_provider || ':' || v_ext, initcap(p_provider));
  if (p_order#>>'{prepaid,amountPaise}') is not null then
    insert into payments (restaurant_id, session_id, method, amount_paise, reference, staff_name)
    values (v_rest, v_sid, 'online', (p_order#>>'{prepaid,amountPaise}')::int, left(coalesce(p_order#>>'{prepaid,reference}', v_ext), 80), initcap(p_provider));
  end if;
  update integrations set last_event_at = now(), events = events + 1 where restaurant_id = v_rest and provider = p_provider;
  return v_res || jsonb_build_object('ok', true, 'sessionId', v_sid, 'bill', check_bill(v_sid));
end $$;

-- ---------- self-serve signup + Saffron Labs platform console ----------
create table if not exists platform_config (
  id boolean primary key default true check (id),
  signup_code_hash text,
  platform_pin_hash text
);
alter table platform_config enable row level security;
create table if not exists platform_attempts (id bigserial primary key, kind text not null, at timestamptz not null default now());
alter table platform_attempts enable row level security;

-- Run once from the SQL editor: select platform_set_secrets('<signup code for new restaurants>', '<platform console PIN>');
create or replace function platform_set_secrets(p_signup_code text, p_platform_pin text) returns void
language plpgsql security definer set search_path = public, extensions as $$
begin
  if length(coalesce(p_signup_code, '')) < 6 or length(coalesce(p_platform_pin, '')) < 8 then
    raise exception 'Use a signup code of 6+ characters and a platform PIN of 8+ characters.';
  end if;
  insert into platform_config (id, signup_code_hash, platform_pin_hash) values (true, crypt(p_signup_code, gen_salt('bf')), crypt(p_platform_pin, gen_salt('bf')))
  on conflict (id) do update set signup_code_hash = excluded.signup_code_hash, platform_pin_hash = excluded.platform_pin_hash;
end $$;

create or replace function platform_ok(p_kind text, p_secret text) returns boolean
language plpgsql security definer set search_path = public, extensions as $$
declare v_hash text;
begin
  if (select count(*) from platform_attempts where kind = p_kind and at > now() - interval '10 minutes') >= 10 then return false; end if;
  select case when p_kind = 'signup' then signup_code_hash else platform_pin_hash end into v_hash from platform_config where id;
  if v_hash is null or crypt(coalesce(p_secret, ''), v_hash) <> v_hash then
    insert into platform_attempts (kind) values (p_kind);
    return false;
  end if;
  return true;
end $$;

-- {code, name, slug, ownerName, ownerPin, tables, gstRateBp, phone?, address?, gstin?}
create or replace function create_restaurant(p_r jsonb) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare v_slug text := lower(btrim(coalesce(p_r->>'slug', ''))); v_name text := btrim(coalesce(p_r->>'name', '')); v_id uuid;
  v_tables integer := coalesce((p_r->>'tables')::int, 0); i integer; v_rate integer := coalesce((p_r->>'gstRateBp')::int, 500);
begin
  if not platform_ok('signup', p_r->>'code') then return jsonb_build_object('error', 'That signup code is not valid.'); end if;
  if v_name = '' or length(v_name) > 80 then return jsonb_build_object('error', 'Enter the restaurant name.'); end if;
  if v_slug !~ '^[a-z0-9][a-z0-9-]{2,39}$' then return jsonb_build_object('error', 'The web address must be 3-40 letters, numbers or dashes.'); end if;
  if v_slug in ('admin', 'api', 'platform', 'signup', 'www', 'app') or exists (select 1 from restaurants where slug = v_slug) then
    return jsonb_build_object('error', 'That web address is taken. Try another.');
  end if;
  if coalesce(p_r->>'ownerPin', '') !~ '^[0-9]{4,8}$' then return jsonb_build_object('error', 'The owner PIN must be 4 to 8 digits.'); end if;
  if btrim(coalesce(p_r->>'ownerName', '')) = '' then return jsonb_build_object('error', 'Enter the owner''s name.'); end if;
  if v_tables not between 0 and 100 then return jsonb_build_object('error', 'Tables must be 0-100.'); end if;
  if v_rate not in (0, 500, 1200, 1800) then v_rate := 500; end if;
  insert into restaurants (slug, name, phone, address, gstin, gst_rate_bp, plan, trial_ends_at)
  values (v_slug, v_name, nullif(left(btrim(coalesce(p_r->>'phone', '')), 30), ''), nullif(left(btrim(coalesce(p_r->>'address', '')), 200), ''),
          nullif(upper(btrim(coalesce(p_r->>'gstin', ''))), ''), v_rate, 'trial', now() + interval '30 days')
  returning id into v_id;
  insert into restaurant_secrets (restaurant_id) values (v_id) on conflict do nothing;
  insert into staff_members (restaurant_id, name, role, pin_lookup) values (v_id, left(btrim(p_r->>'ownerName'), 40), 'owner', pin_lookup_of(v_id, p_r->>'ownerPin'));
  insert into categories (restaurant_id, slug, name, sort_order) values (v_id, 'mains', 'Mains', 0), (v_id, 'drinks', 'Drinks', 1);
  for i in 1..v_tables loop
    insert into dining_tables (restaurant_id, label) values (v_id, 'T-' || lpad(i::text, 2, '0'));
  end loop;
  return jsonb_build_object('ok', true, 'slug', v_slug);
end $$;

create or replace function platform_restaurants(p_pin text) returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  if not platform_ok('platform', p_pin) then return jsonb_build_object('error', 'Wrong PIN.'); end if;
  return jsonb_build_object('restaurants', (select coalesce(jsonb_agg(x order by x."createdAt" desc), '[]'::jsonb) from (
    select r.id, r.slug, r.name, r.plan, r.status, r.trial_ends_at as "trialEndsAt", r.org_id as "orgId", r.created_at as "createdAt", r.phone,
           (select count(*) from dining_tables t where t.restaurant_id = r.id and t.is_active) as tables,
           (select count(*) from staff_members m where m.restaurant_id = r.id and m.is_active) as staff,
           (select count(*) from orders o where o.restaurant_id = r.id and o.created_at > now() - interval '30 days') as "orders30d",
           (select coalesce(sum((s.bill_snapshot->>'totalPaise')::bigint), 0) from table_sessions s where s.restaurant_id = r.id and s.settled_at > now() - interval '30 days') as "billed30dPaise",
           (select max(o.created_at) from orders o where o.restaurant_id = r.id) as "lastOrderAt"
      from restaurants r) x));
end $$;

-- {id, plan?, status?, trialEndsAt?, orgId? ('' clears)}
create or replace function platform_update_restaurant(p_pin text, p_r jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  if not platform_ok('platform', p_pin) then return jsonb_build_object('error', 'Wrong PIN.'); end if;
  update restaurants set
    plan = coalesce(nullif(p_r->>'plan', ''), plan), status = coalesce(nullif(p_r->>'status', ''), status),
    trial_ends_at = case when p_r ? 'trialEndsAt' then nullif(p_r->>'trialEndsAt', '')::timestamptz else trial_ends_at end,
    org_id = case when p_r ? 'orgId' then nullif(p_r->>'orgId', '')::uuid else org_id end
  where id = (p_r->>'id')::uuid;
  return jsonb_build_object('ok', true);
end $$;

-- Owners of a chain see every outlet the platform grouped with theirs.
create or replace function admin_outlets(p_slug text, p_pin text, p_days integer default 1) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_chk jsonb; v_org uuid; v_from timestamptz; v_days integer := greatest(1, least(coalesce(p_days, 1), 90));
begin
  v_chk := staff_gate(p_slug, p_pin, 'admin', 'owner');
  if v_chk ? 'error' then return v_chk; end if;
  select org_id into v_org from restaurants where id = (v_chk->>'rest')::uuid;
  v_from := ist_start(ist_day(now()) - (v_days - 1));
  return jsonb_build_object('outlets', (select coalesce(jsonb_agg(x order by x."billedPaise" desc), '[]'::jsonb) from (
    select r.slug, r.name, r.id = (v_chk->>'rest')::uuid as current,
           (select count(*) from table_sessions s where s.restaurant_id = r.id and s.settled_at >= v_from) as bills,
           (select coalesce(sum((s.bill_snapshot->>'totalPaise')::bigint), 0) from table_sessions s where s.restaurant_id = r.id and s.settled_at >= v_from) as "billedPaise",
           (select count(*) from table_sessions s where s.restaurant_id = r.id and s.status = 'open') as "openChecks"
      from restaurants r where r.id = (v_chk->>'rest')::uuid or (v_org is not null and r.org_id = v_org)) x));
end $$;

-- ---------- grants ----------
do $$
declare f text;
begin
  foreach f in array array['day_summary(uuid, date)', 'platform_set_secrets(text, text)', 'platform_ok(text, text)']
  loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
  end loop;
  foreach f in array array[
    'pos_day(text, text, text, date)', 'pos_cash_move(text, text, text, text, integer, text)', 'pos_close_day(text, text, text, integer, text)',
    'pos_reservations(text, text, text, date)', 'pos_save_reservation(text, text, text, jsonb)', 'pos_reservation_status(text, text, text, uuid, text, uuid)',
    'pos_find_customer(text, text, text, text)', 'admin_customers(text, text, text)', 'admin_billing(text, text)', 'admin_save_billing(text, text, jsonb)',
    'admin_set_item_gst(text, text, uuid, integer)', 'admin_menu(text, text)', 'admin_suppliers(text, text)', 'admin_save_supplier(text, text, jsonb)',
    'admin_save_purchase(text, text, jsonb)', 'admin_mark_purchase_paid(text, text, uuid, boolean)', 'admin_report(text, text, date, date)',
    'admin_audit(text, text, integer)', 'admin_integrations(text, text)', 'admin_new_integration(text, text, text)',
    'admin_toggle_integration(text, text, text, boolean)', 'ingest_external_order(text, text, text, jsonb)', 'create_restaurant(jsonb)',
    'platform_restaurants(text)', 'platform_update_restaurant(text, jsonb)', 'admin_outlets(text, text, integer)']
  loop
    execute format('revoke all on function %s from public', f);
    execute format('grant execute on function %s to anon, authenticated', f);
  end loop;
end $$;
