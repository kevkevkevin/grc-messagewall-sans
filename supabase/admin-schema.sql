-- Admin sessions are available only to the server-side Edge Function.
begin;

create table if not exists public.wall_admin_sessions (
    token_hash text primary key check (token_hash ~ '^[a-f0-9]{64}$'),
    created_at timestamptz not null default now(),
    expires_at timestamptz not null
);
create index if not exists wall_admin_sessions_expires_idx on public.wall_admin_sessions (expires_at);
alter table public.wall_admin_sessions enable row level security;
revoke all on public.wall_admin_sessions from public, anon, authenticated;
grant select, insert, delete on public.wall_admin_sessions to service_role;

create table if not exists public.wall_admin_login_limits (
    id text primary key,
    attempts integer not null,
    window_started_at timestamptz not null
);
alter table public.wall_admin_login_limits enable row level security;
revoke all on public.wall_admin_login_limits from public, anon, authenticated;
grant select, insert, update on public.wall_admin_login_limits to service_role;

create or replace function public.consume_wall_admin_login()
returns boolean language plpgsql security invoker set search_path = '' as $$
declare allowed boolean;
begin
    insert into public.wall_admin_login_limits (id, attempts, window_started_at)
    values ('admin-login', 1, now())
    on conflict (id) do update set
        attempts = case when wall_admin_login_limits.window_started_at < now() - interval '1 minute'
            then 1 else least(wall_admin_login_limits.attempts + 1, 11) end,
        window_started_at = case when wall_admin_login_limits.window_started_at < now() - interval '1 minute'
            then now() else wall_admin_login_limits.window_started_at end
    returning attempts <= 10 into allowed;
    return allowed;
end;
$$;
revoke all on function public.consume_wall_admin_login() from public, anon, authenticated;
grant execute on function public.consume_wall_admin_login() to service_role;
grant select, insert, delete on public.messages to service_role;
grant usage on sequence public.messages_id_seq to service_role;

commit;
