-- The tenant scope. The app sets app.scope = '<tenant uuid>|<expiry epoch>|<hmac-sha256 hex>' for one
-- transaction. A plain app.tenant_id would be enough for SQL we wrote ourselves; it is not enough for
-- SQL a model wrote, because that SQL could set it to something else. A scope can't be forged without
-- the key, and the key is in a schema no login can read. Anything wrong means no tenant, so no rows.

create table fd_private.scope_key (only_row boolean primary key default true check (only_row), key bytea not null);
revoke all on fd_private.scope_key from public;

-- HMAC-SHA256 from the built-in sha256(), so no extension is needed. Keys are at most 64 bytes (checked on write).
create function fd_private.hmac_sha256(msg bytea, key bytea) returns bytea
language plpgsql immutable strict set search_path = pg_catalog as $$
declare
  k bytea := key || decode(repeat('00', 64 - length(key)), 'hex');
  ipad bytea := ''; opad bytea := '';
begin
  for i in 0..63 loop
    ipad := ipad || set_byte('\x00'::bytea, 0, get_byte(k, i) # 54);
    opad := opad || set_byte('\x00'::bytea, 0, get_byte(k, i) # 92);
  end loop;
  return sha256(opad || sha256(ipad || msg));
end $$;

create function fd.scope_tenant() returns uuid
language plpgsql stable security definer set search_path = pg_catalog as $$
declare
  raw text := current_setting('app.scope', true);
  parts text[];
  k bytea;
begin
  if raw is null or raw = '' then return null; end if;
  parts := string_to_array(raw, '|');
  if array_length(parts, 1) <> 3
     or parts[1] !~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
     or parts[2] !~ '^[0-9]{10}$'
     or parts[3] !~ '^[0-9a-f]{64}$' then return null; end if;
  if parts[2]::bigint < extract(epoch from clock_timestamp()) then return null; end if;
  select key into k from fd_private.scope_key;
  if k is null then return null; end if;
  -- Hashes are compared, not the signatures, so the time taken says nothing about how many characters match.
  if sha256(fd_private.hmac_sha256(convert_to(parts[1] || '|' || parts[2], 'UTF8'), k)) <> sha256(decode(parts[3], 'hex')) then
    return null;
  end if;
  return parts[1]::uuid;
end $$;

grant usage, create on schema fd_private to fd_owner; -- create: needed to own a function here, taken back below
grant select on fd_private.scope_key to fd_owner;
alter function fd_private.hmac_sha256(bytea, bytea) owner to fd_owner;
alter function fd.scope_tenant() owner to fd_owner;
revoke create on schema fd_private from fd_owner;
revoke all on function fd_private.hmac_sha256(bytea, bytea) from public;
revoke all on function fd.scope_tenant() from public;
grant execute on function fd.scope_tenant() to fd_app, fd_query;

-- Row-level security on every table, also for the table owner (FORCE).
do $$
declare t text;
begin
  foreach t in array array['tenants','users','technicians','customers','tickets','ticket_messages',
                           'audit_log','mcp_tokens','tenant_limits'] loop
    execute format('alter table fd.%I owner to fd_owner', t);
    execute format('alter table fd.%I enable row level security', t);
    execute format('alter table fd.%I force row level security', t);
    execute format('revoke all on fd.%I from public', t);
    -- (select ...) so the check runs once per query, not once per row
    execute format('create policy tenant_only on fd.%I to fd_app, fd_query using (%I = (select fd.scope_tenant())) with check (%I = (select fd.scope_tenant()))',
                   t, case t when 'tenants' then 'id' else 'tenant_id' end, case t when 'tenants' then 'id' else 'tenant_id' end);
    execute format('create policy clone on fd.%I to fd_cloner using (true) with check (true)', t);
    execute format('grant select, insert, delete on fd.%I to fd_cloner', t);
  end loop;
end $$;
grant update (last_used_at) on fd.mcp_tokens to fd_cloner;

-- What AI-written SQL may read. No tenant_id, emails, phone numbers or message bodies.
grant select (id, name, team, hired_on, active) on fd.technicians to fd_query;
grant select (id, name, kind, city, created_at) on fd.customers to fd_query;
grant select (id, customer_id, technician_id, subject, category, priority, status, created_at, scheduled_for,
              closed_at, invoice_total) on fd.tickets to fd_query;
grant select (id, ticket_id, author_kind, created_at) on fd.ticket_messages to fd_query;

-- What the app may do. It never deletes, and can't rewrite the audit log.
grant select on fd.tenants, fd.users, fd.technicians, fd.customers, fd.tickets, fd.ticket_messages,
                fd.audit_log, fd.mcp_tokens, fd.tenant_limits to fd_app;
grant update (status, closed_at, version, updated_at) on fd.tickets to fd_app;
grant insert (tenant_id, actor, action, outcome, detail, input_tokens, output_tokens) on fd.audit_log to fd_app;
grant insert (tenant_id, name, token_hash, hint) on fd.mcp_tokens to fd_app;
grant update (revoked_at) on fd.mcp_tokens to fd_app;
grant update (asks_per_minute, asks_per_day) on fd.tenant_limits to fd_app;

-- Supabase's API roles have no business here. (They don't exist on a plain Postgres.)
do $$
declare r text;
begin
  foreach r in array array['anon', 'authenticated', 'service_role'] loop
    if exists (select from pg_roles where rolname = r) then
      execute format('revoke all on schema fd, fd_private from %I', r);
      execute format('revoke all on all tables in schema fd, fd_private from %I', r);
      execute format('revoke all on all functions in schema fd, fd_private from %I', r);
    end if;
  end loop;
end $$;
