-- Company names that start with the same word ("Demo Company 1", "Demo Company 2"): the first word alone
-- can't tell them apart, so it only counts when the asking company's own name doesn't start with it.
-- The full name always counts.
create or replace function fd.names_other_tenant(p_text text) returns boolean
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
          lower(split_part(o.name, ' ', 1)) <> lower(split_part(mine.name, ' ', 1))
          and lower(p_text) ~ ('\m' || o.word || '\M')
          and not exists (
            select from fd.customers c
            where c.tenant_id = me and position(lower(c.name) in lower(p_text)) > 0
              and lower(c.name) ~ ('\m' || o.word || '\M')
          )
        )
      )
  );
end $$;
