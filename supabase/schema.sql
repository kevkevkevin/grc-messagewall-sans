-- Public event guest book. Guests can read notes and submit new ones.
begin;

create table public.messages (
    id bigint generated always as identity primary key,
    name text not null check (char_length(btrim(name)) between 1 and 120),
    mode text not null default 'text' check (mode in ('text', 'draw')),
    content text not null,
    created_at timestamptz not null default now(),
    constraint messages_content_valid check (
        (mode = 'text' and char_length(btrim(content)) between 1 and 5000)
        or (mode = 'draw' and char_length(content) between 1 and 2000000
            and content ~ '^data:image/(png|jpeg|webp);base64,')
    )
);

create index messages_created_at_id_idx on public.messages (created_at desc, id desc);
alter table public.messages enable row level security;

revoke all on public.messages from public, anon, authenticated;
grant select on public.messages to anon, authenticated;
grant insert (name, mode, content) on public.messages to anon, authenticated;
revoke all on sequence public.messages_id_seq from public, anon, authenticated;
grant usage on sequence public.messages_id_seq to anon, authenticated;

create policy "Read public guest book messages"
    on public.messages for select to anon, authenticated using (true);

create policy "Submit a valid guest book message"
    on public.messages for insert to anon, authenticated
    with check (
        char_length(btrim(name)) between 1 and 120
        and (
            (mode = 'text' and char_length(btrim(content)) between 1 and 5000)
            or (mode = 'draw' and char_length(content) between 1 and 2000000
                and content ~ '^data:image/(png|jpeg|webp);base64,')
        )
    );

alter publication supabase_realtime add table public.messages;

commit;
