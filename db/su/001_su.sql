-- PlayPitch SU control plane (PostgreSQL 16). Plan v2.
create extension if not exists citext;
create extension if not exists pgcrypto;
create schema if not exists su;

create type su.admin_status as enum ('active', 'suspended');
create type su.install_status as enum ('pending', 'active', 'suspended', 'retired');
create type su.org_status as enum ('active', 'suspended');
create type su.direction as enum ('credit', 'debit');
create type su.push_status as enum ('pending', 'sent', 'applied', 'failed');

create table su.su_admins (
  id                   uuid primary key default gen_random_uuid(),
  email                citext not null unique,
  password_hash        text not null,
  name                 text not null,
  totp_secret          text,
  totp_enabled         boolean not null default false,
  must_change_password boolean not null default true,
  status               su.admin_status not null default 'active',
  failed_logins        int not null default 0,
  locked_until         timestamptz,
  last_login_at        timestamptz,
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now()
);

create table su.su_sessions (
  id          uuid primary key default gen_random_uuid(),
  admin_id    uuid not null references su.su_admins,
  token_hash  bytea not null unique,
  ip          inet,
  user_agent  text,
  created_at  timestamptz not null default now(),
  expires_at  timestamptz not null,
  revoked_at  timestamptz
);

create table su.installations (
  id                    uuid primary key default gen_random_uuid(),
  name                  text not null,
  domain                citext not null unique,
  api_base_url          text not null check (api_base_url like 'https://%' or api_base_url like 'http://localhost%'),
  key_id                text not null unique,
  hmac_secret           text not null,          -- encrypted by the app before insert
  prev_hmac_secret      text,
  secret_rotated_at     timestamptz,
  status                su.install_status not null default 'pending',
  credit_balance        bigint not null default 0 check (credit_balance >= 0),
  last_reported_balance bigint,
  last_seen_at          timestamptz,
  last_reconciled_at    timestamptz,
  contact_name          text,
  contact_email         citext,
  notes                 text,
  created_by            uuid references su.su_admins,
  created_at            timestamptz not null default now(),
  updated_at            timestamptz not null default now()
);

create table su.installation_orgs (
  id                    uuid primary key default gen_random_uuid(),   -- same id as core.orgs on the site
  installation_id       uuid not null references su.installations,
  name                  text not null,
  slug                  citext not null,
  primary_domain        citext,
  status                su.org_status not null default 'active',
  credit_balance        bigint not null default 0 check (credit_balance >= 0),
  last_reported_balance bigint,
  last_seen_at          timestamptz,
  daily_push_cap        bigint check (daily_push_cap > 0),
  created_at            timestamptz not null default now(),
  updated_at            timestamptz not null default now(),
  unique (installation_id, slug)
);

create table su.credit_ledger (
  id               bigint generated always as identity primary key,
  installation_id  uuid not null references su.installations,
  org_id           uuid not null references su.installation_orgs,
  direction        su.direction not null,
  amount           bigint not null check (amount > 0),
  balance_after    bigint not null check (balance_after >= 0),
  idempotency_key  text not null unique,
  note             text,
  created_by       uuid references su.su_admins,
  created_at       timestamptz not null default now()
);
create index credit_ledger_org_idx on su.credit_ledger (org_id, created_at desc);

create table su.credit_push_outbox (
  id               uuid primary key default gen_random_uuid(),
  ledger_id        bigint not null unique references su.credit_ledger,
  installation_id  uuid not null references su.installations,
  status           su.push_status not null default 'pending',
  attempts         int not null default 0,
  next_attempt_at  timestamptz not null default now(),
  response_code    int,
  last_error       text,
  site_txn_id      uuid,
  applied_at       timestamptz,
  updated_at       timestamptz not null default now()
);
create index outbox_due_idx on su.credit_push_outbox (next_attempt_at) where status in ('pending', 'sent');

create table su.su_audit_log (
  id           bigint generated always as identity primary key,
  admin_id     uuid,
  action       text not null,
  target_type  text,
  target_id    uuid,
  details      jsonb not null default '{}',
  ip           inet,
  created_at   timestamptz not null default now()
);

create or replace function su.append_only() returns trigger language plpgsql as $$
begin raise exception '% is append-only', tg_table_name using errcode = '42501'; end $$;
create trigger credit_ledger_append_only before update or delete on su.credit_ledger
  for each row execute function su.append_only();

-- Writes a ledger row and its outbox job in one transaction. Locks the org row, so balances never go negative.
-- A repeated idempotency key returns the first row.
create or replace function su.send_credits(p_org uuid, p_direction su.direction, p_amount bigint, p_key text,
                                           p_note text, p_admin uuid, p_at timestamptz default now())
returns su.credit_ledger language plpgsql as $$
declare
  o su.installation_orgs;
  i su.installations;
  r su.credit_ledger;
  nb bigint;
begin
  select * into r from su.credit_ledger where idempotency_key = p_key;
  if found then return r; end if;
  select * into o from su.installation_orgs where id = p_org for update;
  if not found then raise exception 'org % not found', p_org; end if;
  select * into i from su.installations where id = o.installation_id for update;
  if i.status <> 'active' or o.status <> 'active' then raise exception 'site or org is not active' using errcode = '42501'; end if;
  nb := o.credit_balance + case when p_direction = 'credit' then p_amount else -p_amount end;
  if nb < 0 then raise exception 'org balance would go below zero' using errcode = '23514'; end if;
  update su.installation_orgs set credit_balance = nb, updated_at = p_at where id = o.id;
  update su.installations set credit_balance = credit_balance + (nb - o.credit_balance), updated_at = p_at where id = i.id;
  insert into su.credit_ledger (installation_id, org_id, direction, amount, balance_after, idempotency_key, note, created_by, created_at)
  values (i.id, o.id, p_direction, p_amount, nb, p_key, p_note, p_admin, p_at) returning * into r;
  insert into su.credit_push_outbox (ledger_id, installation_id, next_attempt_at, updated_at) values (r.id, i.id, p_at, p_at);
  insert into su.su_audit_log (admin_id, action, target_type, target_id, details, created_at)
  values (p_admin, 'credit_' || p_direction, 'org', o.id, jsonb_build_object('amount', p_amount, 'ledger_id', r.id), p_at);
  return r;
end $$;
