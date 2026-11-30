-- All tenants' AI-written SQL runs as one login, and Postgres lets sessions of one login see each other's
-- query text, cancel each other, and count each other's rows through statistics. The guard refuses all of
-- that; here the database does too. Only a superuser can take these rights away. Elsewhere (Supabase) this
-- changes nothing, and migrate.ts says so: there the guard is the only thing in the way of these.
do $$
declare f text;
begin
  if not (select rolsuper from pg_roles where rolname = current_user) then
    raise warning 'NOT_HARDENED: pg_catalog rights can only be revoked by a superuser';
    return;
  end if;
  revoke select on pg_catalog.pg_stat_activity, pg_catalog.pg_locks, pg_catalog.pg_stat_user_tables, pg_catalog.pg_stat_all_tables,
    pg_catalog.pg_statio_all_tables, pg_catalog.pg_stats, pg_catalog.pg_class from public;
  for f in
    select p.oid::regprocedure::text from pg_proc p
    where p.pronamespace = 'pg_catalog'::regnamespace
      and (p.proname in ('pg_stat_get_activity', 'pg_stat_get_backend_activity', 'pg_cancel_backend', 'pg_terminate_backend', 'pg_lock_status',
                         'pg_notify', 'pg_stat_get_live_tuples', 'pg_stat_get_tuples_inserted', 'pg_relation_size', 'pg_total_relation_size',
                         'pg_table_size', 'pg_indexes_size', 'pg_database_size', 'lo_create', 'lo_creat', 'lo_from_bytea')
           or p.proname like 'pg\_%advisory%')
  loop
    execute 'revoke execute on function ' || f || ' from public';
  end loop;
end $$;
