-- UED database schema (run in Supabase SQL Editor)
-- Important: Auth users are provisioned by an administrator. Do not enable public sign-up.
-- ued_address stores a UED username only; it is NOT an Internet email address.
create extension if not exists pgcrypto;

create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  ued_address text not null unique,
  display_name text not null default '',
  role text not null default 'member' check (role in ('member','admin')),
  disabled boolean not null default false,
  created_at timestamptz not null default now(),
  constraint ued_address_format check (ued_address ~ '^[a-z0-9][a-z0-9._-]{2,31}$')
);

create table if not exists public.messages (
  id uuid primary key default gen_random_uuid(),
  sender_id uuid not null references public.profiles(id) on delete restrict,
  recipient_id uuid references public.profiles(id) on delete restrict,
  subject text not null default '' check (char_length(subject) <= 180),
  body text not null default '' check (char_length(body) <= 30000),
  is_draft boolean not null default false,
  is_starred boolean not null default false,
  read_at timestamptz,
  deleted_by_sender boolean not null default false,
  deleted_by_recipient boolean not null default false,
  created_at timestamptz not null default now(),
  constraint draft_has_no_recipient check (not is_draft or recipient_id is null),
  constraint sent_has_recipient check (is_draft or recipient_id is not null)
);

create index if not exists messages_recipient_created_idx on public.messages(recipient_id, created_at desc);
create index if not exists messages_sender_created_idx on public.messages(sender_id, created_at desc);

create table if not exists public.message_attachments (
  id uuid primary key default gen_random_uuid(),
  message_id uuid not null references public.messages(id) on delete cascade,
  owner_id uuid not null references public.profiles(id) on delete cascade,
  object_path text not null unique,
  file_name text not null check (char_length(file_name) <= 255),
  content_type text not null,
  byte_size bigint not null check (byte_size between 1 and 10485760),
  created_at timestamptz not null default now()
);

create or replace function public.ued_is_active_member()
returns boolean language sql stable security definer
set search_path = public
as $$
  select exists(select 1 from public.profiles p where p.id = auth.uid() and p.disabled = false);
$$;

create or replace function public.ued_is_admin()
returns boolean language sql stable security definer
set search_path = public
as $$
  select exists(select 1 from public.profiles p where p.id = auth.uid() and p.role = 'admin' and p.disabled = false);
$$;

create or replace function public.ued_find_recipient(address text)
returns uuid language sql stable security definer
set search_path = public
as $$
  select p.id from public.profiles p
  where lower(p.ued_address) = lower(address) and p.disabled = false
  and public.ued_is_active_member()
  limit 1;
$$;

revoke all on function public.ued_find_recipient(text) from public;
grant execute on function public.ued_find_recipient(text) to authenticated;
revoke all on function public.ued_is_active_member() from public;
grant execute on function public.ued_is_active_member() to authenticated;
revoke all on function public.ued_is_admin() from public;
grant execute on function public.ued_is_admin() to authenticated;


-- Restrict writable columns. A browser user must not promote themselves,
-- change their UED address, or rewrite message routing/content after send.
revoke update on public.profiles from authenticated;
grant update (display_name) on public.profiles to authenticated;

revoke update on public.messages from authenticated;
grant update (is_starred, read_at, deleted_by_sender, deleted_by_recipient)
on public.messages to authenticated;

create or replace function public.ued_guard_message_update()
returns trigger language plpgsql security invoker
set search_path = public
as $$
begin
  if new.sender_id is distinct from old.sender_id
     or new.recipient_id is distinct from old.recipient_id
     or new.subject is distinct from old.subject
     or new.body is distinct from old.body
     or new.is_draft is distinct from old.is_draft
     or new.created_at is distinct from old.created_at then
    raise exception 'Message content and routing are immutable after creation';
  end if;

  if new.deleted_by_sender is distinct from old.deleted_by_sender
     and old.sender_id <> auth.uid() then
    raise exception 'Only the sender can change sender trash state';
  end if;

  if new.deleted_by_recipient is distinct from old.deleted_by_recipient
     and old.recipient_id <> auth.uid() then
    raise exception 'Only the recipient can change recipient trash state';
  end if;

  if new.read_at is distinct from old.read_at
     and old.recipient_id <> auth.uid() then
    raise exception 'Only the recipient can change read state';
  end if;

  if (new.is_starred is distinct from old.is_starred)
     and old.sender_id <> auth.uid()
     and old.recipient_id <> auth.uid() then
    raise exception 'Only a message participant can change star state';
  end if;

  return new;
end;
$$;

drop trigger if exists ued_guard_message_update on public.messages;
create trigger ued_guard_message_update
before update on public.messages
for each row execute function public.ued_guard_message_update();

alter table public.profiles enable row level security;
alter table public.messages enable row level security;
alter table public.message_attachments enable row level security;

drop policy if exists "active members can view profiles" on public.profiles;
create policy "active members can view profiles" on public.profiles
for select to authenticated using (public.ued_is_active_member() and disabled = false);

drop policy if exists "members can update own display name" on public.profiles;
create policy "members can update own display name" on public.profiles
for update to authenticated using (id = auth.uid() and public.ued_is_active_member())
with check (id = auth.uid() and public.ued_is_active_member());

drop policy if exists "admins can manage profiles" on public.profiles;
create policy "admins can manage profiles" on public.profiles
for all to authenticated using (public.ued_is_admin()) with check (public.ued_is_admin());

drop policy if exists "participants can read messages" on public.messages;
create policy "participants can read messages" on public.messages
for select to authenticated using (
  public.ued_is_active_member() and
  (sender_id = auth.uid() or recipient_id = auth.uid())
);

drop policy if exists "members can create own messages" on public.messages;
create policy "members can create own messages" on public.messages
for insert to authenticated with check (
  public.ued_is_active_member() and sender_id = auth.uid() and
  ((is_draft = true and recipient_id is null) or
   (is_draft = false and recipient_id is not null and exists(
     select 1 from public.profiles p where p.id = recipient_id and p.disabled = false
   )))
);

drop policy if exists "participants can update own message flags" on public.messages;
create policy "participants can update own message flags" on public.messages
for update to authenticated using (
  public.ued_is_active_member() and (sender_id = auth.uid() or recipient_id = auth.uid())
) with check (
  public.ued_is_active_member() and (sender_id = auth.uid() or recipient_id = auth.uid())
);

drop policy if exists "admins can view all messages" on public.messages;
create policy "admins can view all messages" on public.messages
for select to authenticated using (public.ued_is_admin());

drop policy if exists "participants can read attachment metadata" on public.message_attachments;
create policy "participants can read attachment metadata" on public.message_attachments
for select to authenticated using (
  public.ued_is_active_member() and exists (
    select 1 from public.messages m where m.id = message_id
    and (m.sender_id = auth.uid() or m.recipient_id = auth.uid())
  )
);

-- Storage bucket is private. Create bucket "ued-attachments" as private in Storage UI.
-- File-object policies must be configured after the bucket is created; see README.

-- External email integration (Resend adapter). Run after the base schema above.
-- Mailbox addresses are provisioned by an administrator/server only; browser users
-- cannot create arbitrary sender identities or turn UED into an open relay.
create table if not exists public.external_mailboxes (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null unique references public.profiles(id) on delete cascade,
  email_address text not null unique,
  provider text not null default 'resend' check (provider in ('resend')),
  verified_at timestamptz,
  enabled boolean not null default true,
  created_at timestamptz not null default now(),
  constraint external_mailbox_address_format check (email_address = lower(email_address) and email_address ~ '^[^[:space:]@<>]+@[^[:space:]@<>]+\.[^[:space:]@<>]+$')
);

create table if not exists public.external_emails (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.profiles(id) on delete cascade,
  direction text not null check (direction in ('inbound','outbound')),
  from_address text not null check (char_length(from_address) <= 254),
  to_address text not null check (char_length(to_address) <= 254),
  subject text not null default '' check (char_length(subject) <= 180),
  body_text text not null default '' check (char_length(body_text) <= 50000),
  provider text not null default 'resend',
  provider_email_id text,
  provider_message_id text,
  status text not null check (status in ('sending','accepted','failed','received')),
  error_message text check (error_message is null or char_length(error_message) <= 500),
  is_starred boolean not null default false,
  read_at timestamptz,
  deleted_by_owner boolean not null default false,
  created_at timestamptz not null default now(),
  sent_at timestamptz,
  received_at timestamptz,
  unique (provider_email_id, owner_id)
);
create index if not exists external_emails_owner_direction_created_idx
  on public.external_emails(owner_id, direction, created_at desc);
create index if not exists external_emails_provider_id_idx
  on public.external_emails(provider_email_id);

alter table public.external_mailboxes enable row level security;
alter table public.external_emails enable row level security;

revoke all on public.external_mailboxes from anon, authenticated;
grant select on public.external_mailboxes to authenticated;
drop policy if exists "users can view own external mailbox" on public.external_mailboxes;
create policy "users can view own external mailbox" on public.external_mailboxes
for select to authenticated using (owner_id = auth.uid() and public.ued_is_active_member());

revoke all on public.external_emails from anon, authenticated;
grant select on public.external_emails to authenticated;
grant update (is_starred, read_at, deleted_by_owner) on public.external_emails to authenticated;
drop policy if exists "users can read own external emails" on public.external_emails;
create policy "users can read own external emails" on public.external_emails
for select to authenticated using (owner_id = auth.uid() and public.ued_is_active_member());
drop policy if exists "users can update own external email flags" on public.external_emails;
create policy "users can update own external email flags" on public.external_emails
for update to authenticated using (owner_id = auth.uid() and public.ued_is_active_member())
with check (owner_id = auth.uid() and public.ued_is_active_member());

create or replace function public.ued_guard_external_email_update()
returns trigger language plpgsql security invoker set search_path = public as $$
begin
  if new.owner_id is distinct from old.owner_id
     or new.direction is distinct from old.direction
     or new.from_address is distinct from old.from_address
     or new.to_address is distinct from old.to_address
     or new.subject is distinct from old.subject
     or new.body_text is distinct from old.body_text
     or new.provider is distinct from old.provider
     or new.provider_email_id is distinct from old.provider_email_id
     or new.provider_message_id is distinct from old.provider_message_id
     or new.status is distinct from old.status
     or new.created_at is distinct from old.created_at then
    raise exception 'External email content and routing are immutable';
  end if;
  return new;
end;
$$;
drop trigger if exists ued_guard_external_email_update on public.external_emails;
create trigger ued_guard_external_email_update before update on public.external_emails
for each row execute function public.ued_guard_external_email_update();
