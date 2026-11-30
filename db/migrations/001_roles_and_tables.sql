-- Roles. Passwords for the two logins are set by db/migrate.ts from the connection strings, never here.
--   fd_owner   owns every table, cannot log in, does not bypass row-level security
--   fd_cloner  owns the few functions that must see more than one tenant, cannot log in
--   fd_app     the app's login
--   fd_query   the login AI-written SQL runs as: SELECT on listed columns, nothing else
do $$ begin
  if not exists (select from pg_roles where rolname = 'fd_owner')  then create role fd_owner  nologin noinherit; end if;
  if not exists (select from pg_roles where rolname = 'fd_cloner') then create role fd_cloner nologin noinherit; end if;
  if not exists (select from pg_roles where rolname = 'fd_app')    then create role fd_app    login noinherit; end if;
  if not exists (select from pg_roles where rolname = 'fd_query')  then create role fd_query  login noinherit connection limit 10; end if;
end $$;
-- On Supabase the migration login is not a superuser, so it needs to be able to hand objects over.
grant fd_owner, fd_cloner to current_user;

create schema fd;
create schema fd_private;
revoke all on schema fd, fd_private from public;
grant usage on schema fd to fd_app, fd_query, fd_cloner, fd_owner;
grant create on schema fd to fd_owner, fd_cloner;

create table fd.tenants (
  id          uuid primary key default gen_random_uuid(),
  sandbox_id  uuid,                              -- null: a template the visitors' copies are made from
  slot        text not null check (slot in ('a', 'b')),
  name        text not null,
  trade       text not null,
  expires_at  timestamptz,
  created_at  timestamptz not null default now(),
  unique nulls not distinct (sandbox_id, slot)
);

create table fd.users (
  tenant_id  uuid not null references fd.tenants on delete cascade,
  id         int  not null,
  name       text not null,
  email      text not null,
  role       text not null check (role in ('admin', 'member')),
  primary key (tenant_id, id)
);

create table fd.technicians (
  tenant_id  uuid not null references fd.tenants on delete cascade,
  id         int  not null,
  name       text not null,
  team       text not null,
  hired_on   date not null,
  active     boolean not null default true,
  primary key (tenant_id, id)
);

create table fd.customers (
  tenant_id   uuid not null references fd.tenants on delete cascade,
  id          int  not null,
  name        text not null,
  kind        text not null check (kind in ('home', 'business')),
  city        text,
  email       text,
  phone       text,
  created_at  timestamptz not null,
  primary key (tenant_id, id)
);

create table fd.tickets (
  tenant_id      uuid not null references fd.tenants on delete cascade,
  id             int  not null,
  customer_id    int  not null,
  technician_id  int,
  subject        text not null,
  category       text,
  priority       text not null check (priority in ('low', 'normal', 'high', 'urgent')),
  status         text not null check (status in
                   ('new', 'scheduled', 'in_progress', 'waiting_parts', 'waiting_customer', 'completed', 'cancelled')),
  created_at     timestamptz not null,
  scheduled_for  timestamptz,
  closed_at      timestamptz,
  invoice_total  numeric(10, 2),
  version        int not null default 1,         -- an approved status change names the version the person saw
  updated_at     timestamptz not null,
  primary key (tenant_id, id),
  foreign key (tenant_id, customer_id)   references fd.customers (tenant_id, id),
  foreign key (tenant_id, technician_id) references fd.technicians (tenant_id, id),
  check ((status = 'completed') = (closed_at is not null))
);
create index on fd.tickets (tenant_id, status);
create index on fd.tickets (tenant_id, closed_at);

create table fd.ticket_messages (
  tenant_id    uuid not null references fd.tenants on delete cascade,
  id           int  not null,
  ticket_id    int  not null,
  author_kind  text not null check (author_kind in ('customer', 'dispatcher', 'technician', 'system')),
  author_name  text not null,
  body         text not null,
  created_at   timestamptz not null,
  primary key (tenant_id, id),
  foreign key (tenant_id, ticket_id) references fd.tickets (tenant_id, id) on delete cascade
);
create index on fd.ticket_messages (tenant_id, ticket_id);

create table fd.audit_log (
  tenant_id   uuid not null references fd.tenants on delete cascade,
  id          bigint generated always as identity,
  at          timestamptz not null default now(),
  actor       text not null,                     -- 'web:<user>' or 'mcp:<token name>'
  action      text not null,                     -- ask, query, summary, status_change, token_created, ...
  outcome     text not null check (outcome in ('ok', 'blocked', 'limited', 'failed')),
  detail      jsonb not null default '{}',
  input_tokens  int not null default 0,
  output_tokens int not null default 0,
  primary key (tenant_id, id)
);
create index on fd.audit_log (tenant_id, at desc);

create table fd.mcp_tokens (
  tenant_id   uuid not null references fd.tenants on delete cascade,
  id          uuid not null default gen_random_uuid(),
  name        text not null,
  token_hash  bytea not null unique,
  hint        text not null,                     -- last 4 characters, so people can tell tokens apart
  created_at  timestamptz not null default now(),
  last_used_at timestamptz,
  revoked_at  timestamptz,
  primary key (tenant_id, id)
);

create table fd.tenant_limits (
  tenant_id       uuid primary key references fd.tenants on delete cascade,
  asks_per_minute int not null default 5  check (asks_per_minute between 1 and 60),
  asks_per_day    int not null default 60 check (asks_per_day between 1 and 1000)
);
