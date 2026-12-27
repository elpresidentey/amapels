-- Delivery zones, gifting, delivery options, payment event dedupe and
-- server-computed discounts for checkout.
--
-- Safe to re-run: every statement is idempotent. Placeholder zone fees are
-- only inserted when the zones table is empty, so admin edits are preserved.

-- ---------------------------------------------------------------------------
-- 1. Delivery zones (editable in /admin/delivery)
-- ---------------------------------------------------------------------------
create table if not exists public.delivery_zones (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  -- Canonical Nigerian state labels (e.g. 'FCT - Abuja', 'Lagos').
  states text[] not null default '{}',
  standard_fee numeric(10, 2) not null default 0 check (standard_fee >= 0),
  express_fee numeric(10, 2) not null default 0 check (express_fee >= 0),
  standard_min_days integer not null default 1 check (standard_min_days >= 0),
  standard_max_days integer not null default 2 check (standard_max_days >= standard_min_days),
  express_min_days integer not null default 0 check (express_min_days >= 0),
  express_max_days integer not null default 1 check (express_max_days >= express_min_days),
  express_enabled boolean not null default true,
  is_active boolean not null default true,
  sort_order integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

comment on table public.delivery_zones is
  'Editable delivery zones: each active zone owns a set of Nigerian states and prices standard/express delivery. Read/written only from server routes (service role).';

create index if not exists delivery_zones_states_idx
  on public.delivery_zones using gin (states);
create index if not exists delivery_zones_active_sort_idx
  on public.delivery_zones (is_active, sort_order, created_at);

-- Placeholder fees — edit them in Admin → Delivery. Seeded once, only when empty.
insert into public.delivery_zones
  (name, states, standard_fee, express_fee, standard_min_days, standard_max_days, express_min_days, express_max_days, express_enabled, is_active, sort_order)
select
  seed.name, seed.states, seed.standard_fee, seed.express_fee,
  seed.standard_min_days, seed.standard_max_days,
  seed.express_min_days, seed.express_max_days,
  seed.express_enabled, seed.is_active, seed.sort_order
from (
  values
    (
      'Abuja (FCT)',
      array['FCT - Abuja']::text[],
      3000::numeric, 5000::numeric,
      1, 2, 0, 1,
      true, true, 1
    ),
    (
      'Nearby states',
      array[
        'Nasarawa', 'Niger', 'Kogi', 'Kaduna', 'Kwara', 'Benue', 'Plateau',
        'Lagos', 'Ogun', 'Oyo', 'Osun', 'Ekiti', 'Ondo'
      ]::text[],
      4000::numeric, 6500::numeric,
      2, 4, 1, 2,
      true, true, 2
    ),
    (
      'Rest of Nigeria',
      array[
        'Anambra', 'Enugu', 'Ebonyi', 'Abia', 'Imo', 'Delta', 'Edo',
        'Akwa Ibom', 'Cross River', 'Rivers', 'Kano', 'Katsina', 'Jigawa',
        'Bauchi', 'Gombe'
      ]::text[],
      5000::numeric, 7500::numeric,
      3, 6, 2, 3,
      true, true, 3
    ),
    (
      'Remote areas',
      array[
        'Borno', 'Yobe', 'Adamawa', 'Taraba', 'Sokoto', 'Kebbi', 'Zamfara',
        'Bayelsa'
      ]::text[],
      6500::numeric, 9000::numeric,
      5, 8, 3, 5,
      true, true, 4
    )
) as seed(
  name, states, standard_fee, express_fee,
  standard_min_days, standard_max_days,
  express_min_days, express_max_days,
  express_enabled, is_active, sort_order
)
where not exists (select 1 from public.delivery_zones);

-- ---------------------------------------------------------------------------
-- 2. Orders: gifting, delivery snapshot, discounts, checkout attempt token
-- ---------------------------------------------------------------------------
alter table public.orders
  add column if not exists recipient_name text,
  add column if not exists recipient_phone text,
  add column if not exists gift_note text,
  add column if not exists delivery_zone_id uuid references public.delivery_zones(id) on delete set null,
  add column if not exists delivery_zone_name text,
  add column if not exists delivery_option text
    check (delivery_option is null or delivery_option in ('standard', 'express')),
  add column if not exists delivery_eta_min_days integer,
  add column if not exists delivery_eta_max_days integer,
  add column if not exists delivery_area text,
  add column if not exists delivery_landmark text,
  add column if not exists discount_total numeric(10, 2) not null default 0
    check (discount_total >= 0),
  add column if not exists checkout_token text;

comment on column public.orders.delivery_zone_name is
  'Zone name snapshot at purchase time so renaming a zone never rewrites old orders.';
comment on column public.orders.checkout_token is
  'Opaque per-checkout-attempt token from the browser; a newer attempt supersedes older pending ones.';
comment on column public.orders.discount_total is
  'Server-computed discount (0 until a promotion engine is added).';

create index if not exists idx_orders_checkout_token on public.orders(checkout_token);
create index if not exists idx_orders_payment_status on public.orders(payment_status);
create index if not exists idx_orders_delivery_zone on public.orders(delivery_zone_id);
create index if not exists idx_orders_pending_created on public.orders(created_at)
  where payment_status = 'pending';

-- Legacy fulfilment status is now called 'packed'.
update public.orders set status = 'packed' where status = 'processing';

-- Admins can enter a human-readable ETA (e.g. '2–3 days') as well as a date,
-- so the legacy DATE column becomes TEXT. Existing dates stay as ISO strings.
do $$
begin
  if exists (
    select 1
    from information_schema.columns
    where table_schema = 'public'
      and table_name = 'orders'
      and column_name = 'estimated_delivery'
      and data_type <> 'text'
  ) then
    alter table public.orders
      alter column estimated_delivery type text using estimated_delivery::text;
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- 3. Payment events: webhook dedupe + audit trail
-- ---------------------------------------------------------------------------
create table if not exists public.payment_events (
  id text primary key,
  provider text not null default 'bachs',
  event_id text,
  event_type text not null,
  order_id uuid references public.orders(id) on delete set null,
  amount numeric(12, 2),
  currency text,
  payload jsonb not null default '{}'::jsonb,
  outcome text,
  last_error text,
  received_at timestamptz not null default now(),
  processed_at timestamptz
);

comment on table public.payment_events is
  'One row per verified provider webhook event. processed_at = null means an earlier attempt failed and a retry should be processed again.';

create index if not exists payment_events_order_idx on public.payment_events(order_id);
create index if not exists payment_events_type_idx on public.payment_events(event_type);
create index if not exists payment_events_received_idx on public.payment_events(received_at desc);

-- ---------------------------------------------------------------------------
-- 4. Lock down new tables (service role only, same pattern as orders)
-- ---------------------------------------------------------------------------
alter table public.delivery_zones enable row level security;
alter table public.payment_events enable row level security;

revoke all privileges on table public.delivery_zones from anon, authenticated;
revoke all privileges on table public.payment_events from anon, authenticated;
