create extension if not exists pgcrypto;

create table if not exists customers (
  customer_id text primary key,
  email text,
  name text,
  plan text not null default 'pro',
  status text not null default 'active',
  monthly_quota integer not null,
  burst_per_second integer not null default 2,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists api_keys (
  api_key_id uuid primary key default gen_random_uuid(),
  customer_id text not null references customers(customer_id) on delete cascade,
  key_hash text not null unique,
  label text,
  created_at timestamptz not null default now(),
  revoked_at timestamptz
);

create table if not exists monthly_usage (
  customer_id text not null references customers(customer_id) on delete cascade,
  month text not null,
  used integer not null default 0,
  updated_at timestamptz not null default now(),
  primary key (customer_id, month)
);

create table if not exists usage_events (
  usage_event_id bigserial primary key,
  customer_id text not null references customers(customer_id) on delete cascade,
  api_key_id uuid references api_keys(api_key_id) on delete set null,
  route text,
  status_code integer,
  response_bytes integer not null default 0,
  cache_state text,
  created_at timestamptz not null default now()
);

create index if not exists idx_api_keys_customer_id on api_keys(customer_id);
create index if not exists idx_usage_events_customer_created on usage_events(customer_id, created_at desc);
create index if not exists idx_usage_events_route_created on usage_events(route, created_at desc);

create or replace function consume_customer_quota(p_customer_id text, p_month text, p_increment integer default 1)
returns table(used integer)
language plpgsql
security definer
as $$
begin
  insert into monthly_usage (customer_id, month, used)
  values (p_customer_id, p_month, p_increment)
  on conflict (customer_id, month)
  do update set used = monthly_usage.used + p_increment, updated_at = now();

  return query
    select monthly_usage.used
    from monthly_usage
    where customer_id = p_customer_id and month = p_month;
end;
$$;

alter table customers enable row level security;
alter table api_keys enable row level security;
alter table monthly_usage enable row level security;
alter table usage_events enable row level security;

drop policy if exists "service role customers" on customers;
drop policy if exists "service role api_keys" on api_keys;
drop policy if exists "service role monthly_usage" on monthly_usage;
drop policy if exists "service role usage_events" on usage_events;

create policy "service role customers" on customers
  for all
  using (auth.role() = 'service_role')
  with check (auth.role() = 'service_role');

create policy "service role api_keys" on api_keys
  for all
  using (auth.role() = 'service_role')
  with check (auth.role() = 'service_role');

create policy "service role monthly_usage" on monthly_usage
  for all
  using (auth.role() = 'service_role')
  with check (auth.role() = 'service_role');

create policy "service role usage_events" on usage_events
  for all
  using (auth.role() = 'service_role')
  with check (auth.role() = 'service_role');
