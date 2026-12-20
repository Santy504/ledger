-- Catering Ledger (iPhone app): run this once in Supabase > SQL Editor > New query > Run.
-- It is safe to run again later (for example after an update).
-- First change the email on the last line to the email YOU will sign in with.

-- 1. Who may open the books. The owner can add and remove people from inside the app.
create table if not exists public.ledger_members (
  email    text primary key check (email = lower(email)),
  role     text not null default 'member' check (role in ('owner', 'member')),
  added_at timestamptz not null default now()
);
alter table public.ledger_members enable row level security;
-- No policies on purpose: the app reads this table only through the functions below.

-- Your role ('owner' or 'member'), or null. Only counts emails that have been confirmed.
create or replace function public.ledger_role() returns text
language sql stable security definer set search_path = public as $$
  select m.role
  from public.ledger_members m
  join auth.users u on lower(u.email) = m.email
  where u.id = auth.uid() and u.email_confirmed_at is not null
$$;
create or replace function public.ledger_is_member() returns boolean
language sql stable security definer set search_path = public as $$
  select public.ledger_role() is not null
$$;

create or replace function public.ledger_members_list() returns table(email text, role text)
language plpgsql stable security definer set search_path = public as $$
begin
  if public.ledger_role() is distinct from 'owner' then raise exception 'Only the owner can see the team'; end if;
  return query select m.email, m.role from public.ledger_members m order by m.role desc, m.email;
end $$;
create or replace function public.ledger_member_add(p_email text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if public.ledger_role() is distinct from 'owner' then raise exception 'Only the owner can add people'; end if;
  if p_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then raise exception 'That is not an email address'; end if;
  insert into public.ledger_members(email, role) values (lower(trim(p_email)), 'member') on conflict (email) do nothing;
end $$;
create or replace function public.ledger_member_remove(p_email text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if public.ledger_role() is distinct from 'owner' then raise exception 'Only the owner can remove people'; end if;
  delete from public.ledger_members where email = lower(trim(p_email)) and role <> 'owner';
end $$;

-- 2. The books: one row per record (unit, bill, order, payment…), shared by the whole team.
create table if not exists public.ledger_docs (
  col        text not null,
  id         text not null,
  data       jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now(),
  updated_by uuid,
  primary key (col, id)
);
create index if not exists ledger_docs_updated_at on public.ledger_docs (updated_at);
alter table public.ledger_docs enable row level security;
alter table public.ledger_docs replica identity full;

drop policy if exists "team reads"   on public.ledger_docs;
drop policy if exists "team adds"    on public.ledger_docs;
drop policy if exists "team changes" on public.ledger_docs;
drop policy if exists "team deletes" on public.ledger_docs;
create policy "team reads"   on public.ledger_docs for select to authenticated using ((select public.ledger_is_member()));
create policy "team adds"    on public.ledger_docs for insert to authenticated with check ((select public.ledger_is_member()));
create policy "team changes" on public.ledger_docs for update to authenticated using ((select public.ledger_is_member())) with check ((select public.ledger_is_member()));
create policy "team deletes" on public.ledger_docs for delete to authenticated using ((select public.ledger_is_member()));

-- The server sets the time and author of every change (the phone's clock is not trusted).
create or replace function public.ledger_stamp() returns trigger
language plpgsql as $$
begin
  new.updated_at := now();
  new.updated_by := auth.uid();
  return new;
end $$;
drop trigger if exists ledger_stamp on public.ledger_docs;
create trigger ledger_stamp before insert or update on public.ledger_docs for each row execute function public.ledger_stamp();

-- Merge a change into a record without overwriting fields someone else just changed.
create or replace function public.ledger_merge(a jsonb, b jsonb) returns jsonb
language plpgsql immutable as $$
declare k text; v jsonb; r jsonb;
begin
  if a is null or b is null or jsonb_typeof(a) <> 'object' or jsonb_typeof(b) <> 'object' then return b; end if;
  r := a;
  for k, v in select * from jsonb_each(b) loop
    r := jsonb_set(r, array[k], public.ledger_merge(r -> k, v), true);
  end loop;
  return r;
end $$;
create or replace function public.ledger_patch(p_col text, p_id text, p_patch jsonb) returns jsonb
language plpgsql security invoker set search_path = public as $$
declare r jsonb;
begin
  update public.ledger_docs set data = public.ledger_merge(data, p_patch)
   where col = p_col and id = p_id returning data into r;
  if r is null then raise exception 'not_found' using errcode = 'P0002'; end if;
  return r;
end $$;

-- 3. Private settings only the server functions can read (the Zoho Books connection).
create table if not exists public.ledger_private (
  k text primary key,
  v text not null,
  updated_at timestamptz not null default now()
);
alter table public.ledger_private enable row level security;
-- No policies: phones can never read it. The ledger-zoho function uses the service key.

-- 4. Live updates: changes made on one phone appear on the others straight away.
do $$ begin
  alter publication supabase_realtime add table public.ledger_docs;
exception when duplicate_object then null; when undefined_object then null;
end $$;

-- 5. Who can call what.
revoke all on function public.ledger_members_list() from public, anon;
revoke all on function public.ledger_member_add(text) from public, anon;
revoke all on function public.ledger_member_remove(text) from public, anon;
revoke all on function public.ledger_patch(text, text, jsonb) from public, anon;
grant execute on function public.ledger_role(), public.ledger_is_member(), public.ledger_members_list(),
  public.ledger_member_add(text), public.ledger_member_remove(text), public.ledger_patch(text, text, jsonb) to authenticated;

-- 5b. Let signed-in team members use the books table (newer Supabase projects don't do this by themselves).
grant usage on schema public to authenticated;
grant select, insert, update, delete on public.ledger_docs to authenticated;

-- 6. Make yourself the owner: change the email below to yours (lower case), then Run.
insert into public.ledger_members(email, role) values (lower(trim('your-email@example.com')), 'owner')
  on conflict (email) do update set role = 'owner';
