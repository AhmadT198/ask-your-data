-- Data brought in from spreadsheets (src/core/sources). It is stored once per company, on the template, and every
-- visitor's copy of that company reads the same rows. Nobody but the import (the admin login) can change them.
grant create on schema fd to fd_owner, fd_cloner; -- to own what is made here; taken back at the end

create table fd.price_list (
  tenant_id        uuid not null references fd.tenants on delete cascade,
  code             text not null,
  item             text not null,
  category         text not null,                 -- the same words as fd.tickets.category, so the two can be joined
  kind             text not null check (kind in ('part', 'labour')),
  unit             text not null,
  cost_price       numeric(10, 2) check (cost_price >= 0),
  price            numeric(10, 2) not null check (price >= 0),
  price_updated_on date not null,
  primary key (tenant_id, code)
);

create table fd.source_imports (
  tenant_id   uuid not null references fd.tenants on delete cascade,
  table_name  text not null,
  name        text not null,                      -- the file, as people know it
  kind        text not null,                      -- Excel, CSV, Google Sheets
  row_count   int not null,
  imported_at timestamptz not null default now(),
  primary key (tenant_id, table_name)
);

-- The company whose imported rows the current scope may read: its own template (a template is its own).
-- Security definer, because a copy can't see the template's row. It returns an id and nothing else.
create function fd.source_tenant() returns uuid
language sql stable security definer set search_path = pg_catalog as $$
  select tpl.id from fd.tenants me join fd.tenants tpl on tpl.slot = me.slot and tpl.sandbox_id is null
  where me.id = fd.scope_tenant()
$$;
alter function fd.source_tenant() owner to fd_cloner;
revoke all on function fd.source_tenant() from public;
grant execute on function fd.source_tenant() to fd_app, fd_query;

do $$
declare t text; r text;
begin
  foreach t in array array['price_list', 'source_imports'] loop
    execute format('alter table fd.%I owner to fd_owner', t);
    execute format('alter table fd.%I enable row level security', t);
    execute format('alter table fd.%I force row level security', t);
    execute format('revoke all on fd.%I from public', t);
    execute format('create policy own_company on fd.%I for select to fd_app, fd_query using (tenant_id = (select fd.source_tenant()))', t);
    -- Supabase's API roles (they don't exist on a plain Postgres)
    foreach r in array array['anon', 'authenticated', 'service_role'] loop
      if exists (select from pg_roles where rolname = r) then execute format('revoke all on fd.%I from %I', t, r); end if;
    end loop;
  end loop;
end $$;

-- What AI-written SQL may read (no tenant_id), and what the app may read. No one gets insert, update or delete.
grant select (code, item, category, kind, unit, cost_price, price, price_updated_on) on fd.price_list to fd_query;
grant select on fd.price_list, fd.source_imports to fd_app;
revoke create on schema fd from fd_owner, fd_cloner;
