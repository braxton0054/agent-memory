-- Nightly archive job: pg_cron calls the Edge Function admin endpoint through
-- pg_net. The admin API key and function base URL are read from Supabase Vault
-- (vault secrets: `edge_function_url` and `admin_api_key`); when those secrets
-- are absent the job is a no-op so the migration is safe to apply early.
--
-- Set the Vault secrets once with:
--   select vault.create_secret(
--     'https://<project-ref>.supabase.co/functions/v1/api',
--     'edge_function_url'
--   );
--   select vault.create_secret('<ADMIN_API_KEY value>', 'admin_api_key');

create extension if not exists pg_cron;
create extension if not exists pg_net;

create or replace function public.kb_trigger_archive()
returns bigint
language plpgsql
security definer
set search_path = public, extensions, vault, net, cron
as $$
declare
  fn_url text;
  admin_key text;
  request_id bigint;
begin
  select decrypted_secret into fn_url
    from vault.decrypted_secrets
   where name = 'edge_function_url'
   order by created_at desc
   limit 1;

  select decrypted_secret into admin_key
    from vault.decrypted_secrets
   where name = 'admin_api_key'
   order by created_at desc
   limit 1;

  if fn_url is null or trim(fn_url) = ''
     or admin_key is null or trim(admin_key) = '' then
    raise notice 'kb_trigger_archive skipped: Vault secrets edge_function_url/admin_api_key are not set';
    return null;
  end if;

  select net.http_post(
    url := rtrim(trim(fn_url), '/') || '/admin/archive-now',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-api-key', admin_key
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 60000
  ) into request_id;

  return request_id;
end;
$$;

revoke all on function public.kb_trigger_archive() from public, anon, authenticated;
grant execute on function public.kb_trigger_archive() to postgres, service_role;

do $$
declare
  existing bigint;
begin
  select jobid into existing
    from cron.job
   where jobname = 'kb-nightly-archive'
   limit 1;
  if existing is not null then
    perform cron.unschedule(existing);
  end if;
  perform cron.schedule(
    'kb-nightly-archive',
    '15 3 * * *',
    $cron$select public.kb_trigger_archive();$cron$
  );
end
$$;
