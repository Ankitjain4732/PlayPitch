-- PlayPitch site: game catalog, live feed and bets. Plan v2.
create schema if not exists catalog;
create schema if not exists feed;
create schema if not exists bets;

create type catalog.status      as enum ('active', 'hidden');
create type feed.event_status   as enum ('scheduled', 'live', 'completed', 'abandoned');
create type feed.market_kind    as enum ('match_odds', 'session', 'fancy', 'casino');
create type feed.market_status  as enum ('open', 'suspended', 'closed', 'settled', 'void');
create type bets.bet_status     as enum ('open', 'won', 'lost', 'void');
create type bets.request_status as enum ('pending', 'accepted', 'rejected');

-- Level 1: Cricket, Football, Casino
create table catalog.game_types (
  id          uuid primary key default gen_random_uuid(),
  code        citext not null unique,
  name        text not null,
  icon        text,
  status      catalog.status not null default 'active',
  sort_order  int not null default 100
);

-- Level 2: T20 Men, T20 Women, BBL, EPL, Roulette ...
create table catalog.games (
  id            uuid primary key default gen_random_uuid(),
  game_type_id  uuid not null references catalog.game_types,
  code          citext not null unique,
  name          text not null,
  provider      text,
  provider_ref  text,
  engine        text not null check (engine in ('sports_feed', 'casino_rng')),
  config        jsonb not null default '{}',
  status        catalog.status not null default 'active',
  sort_order    int not null default 100
);

create table catalog.org_games (
  org_id           uuid not null references core.orgs on delete cascade,
  game_id          uuid not null references catalog.games,
  enabled          boolean not null default true,
  min_stake        bigint check (min_stake > 0),
  max_stake        bigint check (max_stake > 0),
  config_override  jsonb not null default '{}',
  primary key (org_id, game_id)
);

-- Level 3: one match or one casino round
create table feed.events (
  id                 uuid primary key default gen_random_uuid(),
  game_type_id       uuid not null references catalog.game_types,
  game_id            uuid not null references catalog.games,
  provider           text not null default 'sample',
  provider_event_id  text not null,
  title              text not null,
  team_a             text,
  team_b             text,
  venue              text,
  start_at           timestamptz not null,
  status             feed.event_status not null default 'scheduled',
  result             jsonb,
  updated_at         timestamptz not null default now(),
  unique (provider, provider_event_id)
);
create index events_game_idx on feed.events (game_id, start_at desc);
create index events_status_idx on feed.events (status, start_at);

create table feed.innings (
  event_id      uuid not null references feed.events on delete cascade,
  innings_no    int not null check (innings_no between 1 and 4),
  batting_team  text not null,
  runs          int not null default 0,
  wickets       int not null default 0 check (wickets between 0 and 10),
  balls         int not null default 0,
  target        int,
  updated_at    timestamptz not null default now(),
  primary key (event_id, innings_no)
);

create table feed.ball_events (
  id            bigint generated always as identity,
  event_id      uuid not null,
  innings_no    int not null,
  over_no       int not null,
  ball_no       int not null,
  provider_seq  int not null,
  batter        text,
  bowler        text,
  runs          int not null default 0,
  extras        int not null default 0,
  extra_type    text check (extra_type in ('wide', 'no_ball', 'bye', 'leg_bye')),
  is_wicket     boolean not null default false,
  wicket_type   text,
  raw           jsonb not null default '{}',
  received_at   timestamptz not null default now(),
  primary key (id, received_at),
  unique (event_id, provider_seq, received_at)
) partition by range (received_at);
create index ball_events_event_idx on feed.ball_events (event_id, provider_seq);

create table feed.markets (
  id             uuid primary key default gen_random_uuid(),
  event_id       uuid not null references feed.events on delete cascade,
  game_id        uuid not null references catalog.games,
  kind           feed.market_kind not null,
  name           text not null,
  -- match_odds and casino: decimal odds per selection, e.g. {"IND": 1.85, "AUS": 2.05}
  selections     jsonb,
  -- session and fancy: runs lines and rates (rate 100 = even money)
  no_line        int,
  yes_line       int,
  no_rate        int,
  yes_rate       int,
  status         feed.market_status not null default 'suspended',
  version        bigint not null default 1,
  bet_delay_ms   int not null default 3000,
  max_wait_ms    int not null default 10000,
  matched_stake  bigint not null default 0,
  result         jsonb,
  settled_at     timestamptz,
  updated_at     timestamptz not null default now(),
  unique (event_id, name),
  check (kind in ('match_odds', 'casino') or (no_line is not null and yes_line >= no_line))
);

create table feed.market_versions (
  market_id   uuid not null references feed.markets on delete cascade,
  version     bigint not null,
  status      feed.market_status not null,
  selections  jsonb,
  no_line     int,
  yes_line    int,
  no_rate     int,
  yes_rate    int,
  changed_at  timestamptz not null default now(),
  primary key (market_id, version)
);

create table bets.bet_requests (
  id             uuid primary key default gen_random_uuid(),
  org_id         uuid not null references core.orgs,
  player_id      uuid not null references core.players,
  market_id      uuid not null references feed.markets,
  side           text not null,
  stake          bigint not null check (stake > 0),
  seen_version   bigint not null,
  seen_line      int,
  seen_rate      numeric(8, 2) not null,
  status         bets.request_status not null default 'pending',
  reject_reason  text check (reject_reason in ('rate_changed', 'suspended', 'closed', 'stale', 'insufficient_balance')),
  received_at    timestamptz not null default now(),
  due_at         timestamptz not null,
  decided_at     timestamptz,
  bet_id         uuid
);
create index bet_requests_due_idx on bets.bet_requests (due_at) where status = 'pending';

create table bets.bets (
  id                uuid not null default gen_random_uuid(),
  org_id            uuid not null,
  player_id         uuid not null,
  manager_id        uuid,
  game_type_id      uuid not null,
  game_id           uuid not null,
  event_id          uuid not null,
  market_id         uuid not null,
  side              text not null,
  line              int,
  odds              numeric(8, 2) not null check (odds > 1),   -- decimal; a session rate of 90 is odds 1.90
  stake             bigint not null check (stake > 0),
  potential_return  bigint not null,
  status            bets.bet_status not null default 'open',
  payout            bigint not null default 0,
  placed_at         timestamptz not null default now(),
  settled_at        timestamptz,
  primary key (id, placed_at)
) partition by range (placed_at);
create index bets_player_idx on bets.bets (player_id, placed_at desc);
create index bets_market_open_idx on bets.bets (market_id) where status = 'open';
create index bets_org_idx on bets.bets (org_id, placed_at desc);
create index bets_manager_idx on bets.bets (manager_id, placed_at desc);
create index bets_id_idx on bets.bets (id);

create table bets.settlements (
  id            uuid primary key default gen_random_uuid(),
  market_id     uuid not null unique references feed.markets,
  result        jsonb,
  settled_by    text not null default 'system',
  settled_at    timestamptz not null default now(),
  bets_count    int not null default 0,
  total_staked  bigint not null default 0,
  total_paid    bigint not null default 0,
  note          text
);
