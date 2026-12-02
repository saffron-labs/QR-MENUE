-- Internal helpers are not callable from the browser, and pinned search_path (Supabase security advisor).
-- Already applied to the live project on 2026-12-02 right after 0008/0009.
revoke all on function screen_roles(text), staff_can(jsonb, text), ist_day(timestamptz), ist_start(date),
  inv_on_order_cancel(), inv_on_order_item(), orders_close_settled() from public, anon, authenticated;
alter function screen_roles(text) set search_path = public;
alter function staff_can(jsonb, text) set search_path = public;
alter function ist_day(timestamptz) set search_path = public;
alter function ist_start(date) set search_path = public;
