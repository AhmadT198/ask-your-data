-- The only code that sees more than one tenant. Owned by fd_cloner, pinned search_path, and each
-- returns as little as it can.

-- One row to lock while counting copies. A row only fd_cloner can reach, because anyone may take any
-- advisory lock, including AI-written SQL if the guard ever let it through.
create table fd_private.sandbox_mutex (only_row boolean primary key default true check (only_row));
insert into fd_private.sandbox_mutex default values;
revoke all on fd_private.sandbox_mutex from public;
grant usage on schema fd_private to fd_cloner;
grant select, update on fd_private.sandbox_mutex to fd_cloner;

-- A visitor's private pair of companies: copies of the two templates, dates moved so "last month" has data.
create function fd.create_sandbox(p_base date, p_ttl interval, p_cap int)
returns table (sandbox uuid, tenant uuid, tenant_slot text)
language plpgsql security definer set search_path = pg_catalog as $$
declare
  s uuid := gen_random_uuid();
  shift interval := (current_date - p_base) * interval '1 day';
  tpl record;
  t uuid;
begin
  -- null would mean a copy that never expires, or no cap at all
  if p_base is null or p_cap is null or p_ttl is null then raise exception 'ttl, cap and base are required'; end if;
  if p_ttl > interval '48 hours' or p_ttl <= interval '0' then raise exception 'ttl out of range'; end if;
  perform 1 from fd_private.sandbox_mutex for update;  -- the cap must hold under concurrent entries
  if (select count(distinct x.sandbox_id) from fd.tenants x where x.sandbox_id is not null and x.expires_at > now()) >= p_cap then
    raise exception 'demo_full' using errcode = 'FD001';
  end if;
  for tpl in select * from fd.tenants x where x.sandbox_id is null order by x.slot loop
    t := gen_random_uuid();
    insert into fd.tenants (id, sandbox_id, slot, name, trade, expires_at)
      values (t, s, tpl.slot, tpl.name, tpl.trade, now() + p_ttl);
    insert into fd.tenant_limits (tenant_id) values (t);
    insert into fd.users select t, u.id, u.name, u.email, u.role from fd.users u where u.tenant_id = tpl.id;
    insert into fd.technicians select t, x.id, x.name, x.team, x.hired_on, x.active from fd.technicians x where x.tenant_id = tpl.id;
    insert into fd.customers select t, c.id, c.name, c.kind, c.city, c.email, c.phone, c.created_at + shift
      from fd.customers c where c.tenant_id = tpl.id;
    insert into fd.tickets select t, k.id, k.customer_id, k.technician_id, k.subject, k.category, k.priority, k.status,
      k.created_at + shift, k.scheduled_for + shift, k.closed_at + shift, k.invoice_total, 1, k.updated_at + shift
      from fd.tickets k where k.tenant_id = tpl.id;
    insert into fd.ticket_messages select t, m.id, m.ticket_id, m.author_kind, m.author_name, m.body, m.created_at + shift
      from fd.ticket_messages m where m.tenant_id = tpl.id;
    return query select s, t, tpl.slot;
  end loop;
end $$;

create function fd.delete_expired_sandboxes() returns int
language plpgsql security definer set search_path = pg_catalog as $$
declare n int;
begin
  with gone as (
    select id from fd.tenants where sandbox_id is not null and expires_at < now()
    order by expires_at limit 40  -- a bounded amount of work per call
  )
  delete from fd.tenants t using gone where t.id = gone.id;
  get diagnostics n = row_count;
  return n;
end $$;

-- Token -> tenant, before any tenant is known. Only an exact hash match says anything.
create function fd.mcp_token_tenant(p_hash bytea) returns table (tenant uuid, token_id uuid, token_name text)
language plpgsql security definer set search_path = pg_catalog as $$
begin
  return query
    update fd.mcp_tokens k set last_used_at = now()
    from fd.tenants t
    where k.token_hash = p_hash and k.revoked_at is null and t.id = k.tenant_id and t.expires_at > now()
    returning k.tenant_id, k.id, k.name;
end $$;

-- Is this session's company still there?
create function fd.sandbox_alive(p_tenant uuid, p_sandbox uuid) returns boolean
language sql stable security definer set search_path = pg_catalog as $$
  select exists (select from fd.tenants t where t.id = p_tenant and t.sandbox_id = p_sandbox and t.expires_at > now())
$$;

-- Does the text name a company that is another customer of this SaaS? Returns yes/no, never the name.
-- The first word counts too ("Brightline's customers"), unless the asking tenant has a customer called that.
create function fd.names_other_tenant(p_text text) returns boolean
language plpgsql stable security definer set search_path = pg_catalog as $$
declare
  me uuid := fd.scope_tenant();
begin
  -- A missing scope is a mistake in our code, and "no" would let the question through.
  if me is null then raise exception 'names_other_tenant needs a valid scope'; end if;
  if p_text is null then return false; end if;
  return exists (
    select from fd.tenants mine, (
      select t.*, regexp_replace(lower(split_part(t.name, ' ', 1)), '([^[:alnum:]])', '\\\1', 'g') as word from fd.tenants t
    ) o
    where mine.id = me and o.name <> mine.name and o.word <> ''
      and o.sandbox_id is not distinct from mine.sandbox_id
      and (
        position(lower(o.name) in lower(p_text)) > 0
        or (
          lower(p_text) ~ ('\m' || o.word || '\M')
          and not exists (
            select from fd.customers c
            where c.tenant_id = me and position(lower(c.name) in lower(p_text)) > 0
              and lower(c.name) ~ ('\m' || o.word || '\M')
          )
        )
      )
  );
end $$;

grant execute on function fd.scope_tenant() to fd_cloner;
do $$
declare f text;
begin
  foreach f in array array['fd.create_sandbox(date, interval, int)', 'fd.delete_expired_sandboxes()',
    'fd.mcp_token_tenant(bytea)', 'fd.sandbox_alive(uuid, uuid)', 'fd.names_other_tenant(text)'] loop
    execute 'alter function ' || f || ' owner to fd_cloner';
    execute 'revoke all on function ' || f || ' from public';
    execute 'grant execute on function ' || f || ' to fd_app';
  end loop;
end $$;
revoke create on schema fd from fd_owner, fd_cloner;
