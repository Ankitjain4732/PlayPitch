-- PlayPitch site installation: core schema (orgs, people, wallets, ledger). Plan v2.
create extension if not exists citext;
create extension if not exists pgcrypto;
create extension if not exists pg_trgm;
create schema if not exists core;

create type core.org_status     as enum ('active', 'suspended');
create type core.staff_role     as enum ('owner', 'admin', 'manager');
create type core.account_status as enum ('active', 'suspended', 'deleted');
create type core.wallet_owner   as enum ('org', 'house', 'staff', 'player');
create type core.transfer_kind  as enum ('su_credit', 'su_debit', 'staff_credit', 'staff_debit', 'float_credit', 'float_debit',
                                         'bet_stake', 'bet_win', 'bet_refund', 'account_closed');
-- Player-facing types first; the rest are for org, house and manager-float wallets.
create type core.entry_type     as enum ('credits_added', 'credits_returned', 'game_stake', 'game_win', 'game_refund', 'account_closed',
                                         'su_credit', 'su_debit', 'credits_given', 'credits_taken_back', 'float_received', 'float_returned',
                                         'stake_received', 'payout_made');

create table core.installation_settings (
  id              int primary key default 1 check (id = 1),
  su_key_id       text,
  su_hmac_secret  text,          -- encrypted by the app
  su_base_url     text,
  su_allowed_ips  inet[] not null default '{}',
  updated_at      timestamptz not null default now()
);

create table core.orgs (
  id          uuid primary key,             -- same id as su.installation_orgs
  slug        citext not null unique check (slug ~ '^[a-z0-9-]{2,40}$'),
  name        text not null,
  status      core.org_status not null default 'active',
  created_at  timestamptz not null default now()
);

create table core.org_domains (
  domain      citext primary key,
  org_id      uuid not null references core.orgs on delete cascade,
  is_primary  boolean not null default false
);
create unique index org_domains_one_primary on core.org_domains (org_id) where is_primary;

create table core.org_settings (
  org_id                 uuid primary key references core.orgs on delete cascade,
  site_name              text not null,
  logo_url               text,
  credit_label           text not null default 'Credits',
  min_stake              bigint not null default 10 check (min_stake > 0),
  max_stake              bigint not null default 25000 check (max_stake >= min_stake),
  allow_self_signup      boolean not null default false,
  managers_can_credit    boolean not null default true,
  manager_float_enabled  boolean not null default true,
  branding               jsonb not null default '{}',
  updated_at             timestamptz not null default now()
);

create table core.staff (
  id                    uuid primary key default gen_random_uuid(),
  org_id                uuid not null references core.orgs,
  role                  core.staff_role not null,
  parent_id             uuid references core.staff,
  email                 citext not null,
  password_hash         text not null,
  name                  text not null,
  phone                 text,
  permissions           jsonb not null default '{}',
  totp_secret           text,
  totp_enabled          boolean not null default false,
  must_change_password  boolean not null default true,
  status                core.org_status not null default 'active',
  failed_logins         int not null default 0,
  locked_until          timestamptz,
  last_login_at         timestamptz,
  created_at            timestamptz not null default now(),
  updated_at            timestamptz not null default now(),
  unique (org_id, email),
  constraint staff_parent_required check (role = 'owner' or parent_id is not null)
);
create index staff_parent_idx on core.staff (parent_id);

create table core.players (
  id                    uuid primary key default gen_random_uuid(),
  org_id                uuid not null references core.orgs,
  manager_id            uuid references core.staff,
  created_by            uuid references core.staff,
  username              citext not null check (username ~ '^[a-zA-Z0-9_.]{3,30}$'),
  email                 citext not null,
  password_hash         text not null,
  must_change_password  boolean not null default false,
  display_name          text not null,
  phone                 text,
  avatar_url            text,
  status                core.account_status not null default 'active',
  deleted_at            timestamptz,
  notes                 text,
  failed_logins         int not null default 0,
  locked_until          timestamptz,
  last_login_at         timestamptz,
  created_at            timestamptz not null default now(),
  updated_at            timestamptz not null default now(),
  unique (org_id, username),
  unique (org_id, email)
);
create index players_manager_idx on core.players (manager_id);
create index players_search_idx on core.players using gin ((username::text || ' ' || email::text || ' ' || display_name) gin_trgm_ops);

create table core.auth_sessions (
  id            uuid primary key default gen_random_uuid(),
  org_id        uuid not null references core.orgs,
  subject_type  text not null check (subject_type in ('staff', 'player')),
  subject_id    uuid not null,
  token_hash    bytea not null unique,
  ip            inet,
  user_agent    text,
  created_at    timestamptz not null default now(),
  expires_at    timestamptz not null,
  revoked_at    timestamptz
);

create table core.wallets (
  id          uuid primary key default gen_random_uuid(),
  org_id      uuid not null references core.orgs,
  owner_type  core.wallet_owner not null,
  owner_id    uuid,
  balance     bigint not null default 0,
  updated_at  timestamptz not null default now(),
  constraint wallets_no_negative check (owner_type = 'house' or balance >= 0),
  constraint wallets_owner_present check ((owner_type in ('org', 'house')) = (owner_id is null))
);
create unique index wallets_owner_uq on core.wallets (owner_type, owner_id) where owner_id is not null;
create unique index wallets_org_uq on core.wallets (org_id, owner_type) where owner_id is null;

create table core.transfers (
  id               uuid primary key default gen_random_uuid(),
  org_id           uuid not null references core.orgs,
  kind             core.transfer_kind not null,
  from_wallet      uuid references core.wallets,
  to_wallet        uuid references core.wallets,
  amount           bigint not null check (amount > 0),
  idempotency_key  text not null,
  actor_type       text not null check (actor_type in ('su', 'staff', 'player', 'system')),
  actor_id         uuid,
  game_type_id     uuid,
  game_id          uuid,
  event_id         uuid,
  bet_id           uuid,
  su_ledger_id     bigint,
  note             text,
  reverses         uuid references core.transfers,
  created_at       timestamptz not null default now(),
  unique (org_id, idempotency_key),
  check (from_wallet is not null or kind = 'su_credit'),
  check (to_wallet is not null or kind = 'su_debit'),
  check (from_wallet is distinct from to_wallet)
);
create index transfers_org_idx on core.transfers (org_id, created_at desc);

create table core.ledger_entries (
  id             bigint generated always as identity,
  org_id         uuid not null,
  wallet_id      uuid not null,
  transfer_id    uuid not null,
  entry_type     core.entry_type not null,
  amount         bigint not null check (amount <> 0),
  balance_after  bigint not null,
  game_type_id   uuid,
  game_id        uuid,
  event_id       uuid,
  bet_id         uuid,
  description    text,
  created_at     timestamptz not null default now(),
  primary key (id, created_at)
) partition by range (created_at);
create index ledger_wallet_idx on core.ledger_entries (wallet_id, created_at desc);
create index ledger_org_idx on core.ledger_entries (org_id, created_at desc);
create index ledger_bet_idx on core.ledger_entries (bet_id) where bet_id is not null;
create index ledger_event_idx on core.ledger_entries (event_id) where event_id is not null;

create table core.su_inbound (
  idempotency_key  text primary key,
  nonce            text unique,
  org_id           uuid not null references core.orgs,
  su_ledger_id     bigint not null unique,
  direction        text not null check (direction in ('credit', 'debit')),
  amount           bigint not null check (amount > 0),
  transfer_id      uuid references core.transfers,
  response         jsonb not null default '{}',
  received_at      timestamptz not null default now()
);

create table core.audit_log (
  id           bigint generated always as identity primary key,
  org_id       uuid,
  actor_type   text not null,
  actor_id     uuid,
  action       text not null,
  target_type  text,
  target_id    uuid,
  details      jsonb not null default '{}',
  ip           inet,
  created_at   timestamptz not null default now()
);
create index audit_org_idx on core.audit_log (org_id, created_at desc);
