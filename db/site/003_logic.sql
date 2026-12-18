-- PlayPitch site: partitions, integrity triggers, credit transfers, bet placing and settlement.

-- ---------- monthly partitions ----------
create or replace function core.ensure_partitions(months_back int default 1, months_ahead int default 2)
returns void language plpgsql as $$
declare t text; m date; i int;
begin
  foreach t in array array['core.ledger_entries', 'bets.bets', 'feed.ball_events'] loop
    for i in -months_back..months_ahead loop
      m := (date_trunc('month', now()) + make_interval(months => i))::date;
      execute format('create table if not exists %s partition of %s for values from (%L) to (%L)',
        t || '_' || to_char(m, 'YYYY_MM'), t, m, (m + interval '1 month')::date);
    end loop;
    execute format('create table if not exists %s partition of %s default', t || '_default', t);
  end loop;
end $$;
select core.ensure_partitions(2, 2);

-- ---------- append-only ----------
create or replace function core.append_only() returns trigger language plpgsql as $$
begin raise exception '% is append-only', tg_table_name using errcode = '42501'; end $$;
create trigger ledger_append_only before update or delete on core.ledger_entries for each row execute function core.append_only();
create trigger transfers_append_only before update or delete on core.transfers for each row execute function core.append_only();
create trigger versions_append_only before update or delete on feed.market_versions for each row execute function core.append_only();

-- ---------- new org: settings + org and house wallets ----------
create or replace function core.org_after_insert() returns trigger language plpgsql as $$
begin
  insert into core.org_settings (org_id, site_name) values (new.id, new.name);
  insert into core.wallets (org_id, owner_type) values (new.id, 'org'), (new.id, 'house');
  return new;
end $$;
create trigger org_after_insert after insert on core.orgs for each row execute function core.org_after_insert();

-- ---------- staff: who can create whom ----------
-- owner  -> admin, manager      admin -> manager      manager -> nobody
create or replace function core.staff_check() returns trigger language plpgsql as $$
declare p core.staff;
begin
  if new.parent_id is not null then
    select * into p from core.staff where id = new.parent_id;
    if p.id is null then raise exception 'creator % not found', new.parent_id; end if;
    if p.org_id <> new.org_id then raise exception 'staff must be in the creator''s org' using errcode = '42501'; end if;
    if not ((p.role = 'owner' and new.role in ('admin', 'manager')) or (p.role = 'admin' and new.role = 'manager')) then
      raise exception 'a % cannot create a %', p.role, new.role using errcode = '42501';
    end if;
  end if;
  if tg_op = 'UPDATE' and (new.org_id <> old.org_id or new.role <> old.role) then
    raise exception 'org and role cannot be changed' using errcode = '42501';
  end if;
  return new;
end $$;
create trigger staff_check before insert or update on core.staff for each row execute function core.staff_check();

-- ---------- players: always in the creator's org; a manager's players are tied to that manager ----------
create or replace function core.player_check() returns trigger language plpgsql as $$
declare c core.staff; m core.staff;
begin
  if tg_op = 'INSERT' and new.created_by is not null then
    select * into c from core.staff where id = new.created_by;
    if c.id is null then raise exception 'creator not found'; end if;
    new.org_id := c.org_id;                                   -- auto-assign the creator's org
    if c.role = 'manager' then new.manager_id := c.id; end if;
  end if;
  if new.manager_id is not null then
    select * into m from core.staff where id = new.manager_id;
    if m.id is null or m.role <> 'manager' or m.org_id <> new.org_id then
      raise exception 'manager must be a manager of the same org' using errcode = '23514';
    end if;
  end if;
  if tg_op = 'UPDATE' and new.org_id <> old.org_id then raise exception 'org cannot be changed' using errcode = '42501'; end if;
  return new;
end $$;
create trigger player_check before insert or update on core.players for each row execute function core.player_check();

-- Wallets for players and managers (a manager's float)
create or replace function core.create_wallet() returns trigger language plpgsql as $$
begin
  if tg_table_name = 'players' then
    insert into core.wallets (org_id, owner_type, owner_id) values (new.org_id, 'player', new.id);
  elsif new.role = 'manager' then
    insert into core.wallets (org_id, owner_type, owner_id) values (new.org_id, 'staff', new.id);
  end if;
  return new;
end $$;
create trigger player_wallet after insert on core.players for each row execute function core.create_wallet();
create trigger staff_wallet after insert on core.staff for each row execute function core.create_wallet();

-- ---------- the one place balances change ----------
-- Locks both wallets in a fixed order, writes one transfer and a ledger row per side. A repeated key returns the first transfer.
create or replace function core._move(
  p_org uuid, p_kind core.transfer_kind, p_from uuid, p_to uuid, p_amount bigint, p_key text,
  p_actor_type text, p_actor uuid, p_from_type core.entry_type, p_to_type core.entry_type,
  p_note text default null, p_game_type uuid default null, p_game uuid default null, p_event uuid default null,
  p_bet uuid default null, p_su_ledger bigint default null, p_at timestamptz default now())
returns uuid language plpgsql as $$
declare
  t uuid; w record; fb bigint; tb bigint;
begin
  select id into t from core.transfers where org_id = p_org and idempotency_key = p_key;
  if found then return t; end if;
  if p_amount is null or p_amount <= 0 then raise exception 'amount must be above zero' using errcode = '22023'; end if;
  for w in select id, org_id, owner_type, balance from core.wallets where id in (p_from, p_to) order by id for update loop
    if w.org_id <> p_org then raise exception 'wallet belongs to another org' using errcode = '42501'; end if;
    if w.id = p_from and w.owner_type <> 'house' and w.balance < p_amount then
      raise exception 'insufficient balance' using errcode = '23514';
    end if;
  end loop;
  insert into core.transfers (org_id, kind, from_wallet, to_wallet, amount, idempotency_key, actor_type, actor_id,
                              game_type_id, game_id, event_id, bet_id, su_ledger_id, note, created_at)
  values (p_org, p_kind, p_from, p_to, p_amount, p_key, p_actor_type, p_actor,
          p_game_type, p_game, p_event, p_bet, p_su_ledger, p_note, p_at) returning id into t;
  if p_from is not null then
    update core.wallets set balance = balance - p_amount, updated_at = p_at where id = p_from returning balance into fb;
    insert into core.ledger_entries (org_id, wallet_id, transfer_id, entry_type, amount, balance_after,
                                     game_type_id, game_id, event_id, bet_id, description, created_at)
    values (p_org, p_from, t, p_from_type, -p_amount, fb, p_game_type, p_game, p_event, p_bet, p_note, p_at);
  end if;
  if p_to is not null then
    update core.wallets set balance = balance + p_amount, updated_at = p_at where id = p_to returning balance into tb;
    insert into core.ledger_entries (org_id, wallet_id, transfer_id, entry_type, amount, balance_after,
                                     game_type_id, game_id, event_id, bet_id, description, created_at)
    values (p_org, p_to, t, p_to_type, p_amount, tb, p_game_type, p_game, p_event, p_bet, p_note, p_at);
  end if;
  return t;
end $$;

-- ---------- SU push (only the control API's role may call this; grants come with the app roles) ----------
create or replace function core.su_apply(p_org uuid, p_su_ledger bigint, p_direction text, p_amount bigint,
                                         p_key text, p_nonce text default null, p_note text default null,
                                         p_at timestamptz default now())
returns jsonb language plpgsql as $$
declare
  prev core.su_inbound; ow uuid; t uuid; res jsonb;
begin
  select * into prev from core.su_inbound where idempotency_key = p_key;
  if found then return prev.response; end if;
  select id into ow from core.wallets where org_id = p_org and owner_type = 'org';
  if ow is null then raise exception 'org % not on this site', p_org; end if;
  if p_direction = 'credit' then
    t := core._move(p_org, 'su_credit', null, ow, p_amount, 'su:' || p_key, 'su', null, null, 'su_credit', p_note, p_su_ledger => p_su_ledger, p_at => p_at);
  elsif p_direction = 'debit' then
    t := core._move(p_org, 'su_debit', ow, null, p_amount, 'su:' || p_key, 'su', null, 'su_debit', null, p_note, p_su_ledger => p_su_ledger, p_at => p_at);
  else raise exception 'bad direction';
  end if;
  res := jsonb_build_object('site_txn_id', t, 'org_wallet_balance', (select balance from core.wallets where id = ow));
  insert into core.su_inbound (idempotency_key, nonce, org_id, su_ledger_id, direction, amount, transfer_id, response, received_at)
  values (p_key, p_nonce, p_org, p_su_ledger, p_direction, p_amount, t, res, p_at);
  return res;
end $$;

-- ---------- staff credit moves, with role rules ----------
-- p_target_type: 'player' or 'manager'. p_direction: 'add' gives credits, 'remove' takes them back.
-- owner/admin: org wallet <-> any player or manager float in the org
-- manager:     own float <-> own players only (if the org allows it)
create or replace function core.staff_transfer(p_staff uuid, p_target_type text, p_target uuid, p_direction text,
                                               p_amount bigint, p_key text, p_note text default null,
                                               p_at timestamptz default now())
returns uuid language plpgsql as $$
declare
  s core.staff; src uuid; dst uuid; tgt_org uuid; tgt_mgr uuid; k core.transfer_kind; ft core.entry_type; tt core.entry_type;
begin
  select * into s from core.staff where id = p_staff and status = 'active';
  if s.id is null then raise exception 'staff not active' using errcode = '42501'; end if;
  if p_target_type = 'player' then
    select org_id, manager_id into tgt_org, tgt_mgr from core.players where id = p_target and status = 'active';
  elsif p_target_type = 'manager' then
    select org_id into tgt_org from core.staff where id = p_target and role = 'manager';
  else raise exception 'bad target type'; end if;
  if tgt_org is null or tgt_org <> s.org_id then raise exception 'target not in your org' using errcode = '42501'; end if;

  if s.role in ('owner', 'admin') then
    select id into src from core.wallets where org_id = s.org_id and owner_type = 'org';
  else
    if p_target_type <> 'player' or tgt_mgr is distinct from s.id then
      raise exception 'a manager can only move credits for their own players' using errcode = '42501';
    end if;
    if not (select managers_can_credit from core.org_settings where org_id = s.org_id) then
      raise exception 'managers cannot move credits in this org' using errcode = '42501';
    end if;
    select id into src from core.wallets where owner_type = 'staff' and owner_id = s.id;
  end if;
  select id into dst from core.wallets
   where owner_id = p_target and owner_type = (case when p_target_type = 'player' then 'player' else 'staff' end)::core.wallet_owner;

  if p_target_type = 'player' then
    k := case when p_direction = 'add' then 'staff_credit' else 'staff_debit' end;
    if p_direction = 'add' then ft := 'credits_given'; tt := 'credits_added'; else ft := 'credits_returned'; tt := 'credits_taken_back'; end if;
  else
    k := case when p_direction = 'add' then 'float_credit' else 'float_debit' end;
    if p_direction = 'add' then ft := 'credits_given'; tt := 'float_received'; else ft := 'float_returned'; tt := 'credits_taken_back'; end if;
  end if;

  insert into core.audit_log (org_id, actor_type, actor_id, action, target_type, target_id, details, created_at)
  values (s.org_id, 'staff', s.id, 'credit_' || p_direction, p_target_type, p_target, jsonb_build_object('amount', p_amount), p_at);

  if p_direction = 'add' then
    return core._move(s.org_id, k, src, dst, p_amount, p_key, 'staff', s.id, ft, tt, p_note, p_at => p_at);
  elsif p_direction = 'remove' then
    return core._move(s.org_id, k, dst, src, p_amount, p_key, 'staff', s.id, ft, tt, p_note, p_at => p_at);
  end if;
  raise exception 'direction must be add or remove';
end $$;

-- ---------- markets ----------
create or replace function feed.update_market(p_market uuid, p_status feed.market_status, p_selections jsonb default null,
                                              p_no_line int default null, p_yes_line int default null,
                                              p_no_rate int default null, p_yes_rate int default null,
                                              p_at timestamptz default now())
returns bigint language plpgsql as $$
declare m feed.markets;
begin
  update feed.markets set status = p_status,
         selections = coalesce(p_selections, selections),
         no_line = coalesce(p_no_line, no_line), yes_line = coalesce(p_yes_line, yes_line),
         no_rate = coalesce(p_no_rate, no_rate), yes_rate = coalesce(p_yes_rate, yes_rate),
         version = version + 1, updated_at = p_at
   where id = p_market returning * into m;
  insert into feed.market_versions values (m.id, m.version, m.status, m.selections, m.no_line, m.yes_line, m.no_rate, m.yes_rate, p_at);
  return m.version;
end $$;

-- ---------- bets ----------
-- Re-checks the market version the player saw at the moment of placing. Rejects if the rate moved or the market is not open.
create or replace function bets.place_bet(p_player uuid, p_market uuid, p_side text, p_stake bigint, p_seen_version bigint,
                                          p_key text, p_at timestamptz default now())
returns uuid language plpgsql as $$
declare
  p core.players; m feed.markets; e feed.events; st core.org_settings; og catalog.org_games;
  pw uuid; hw uuid; v_odds numeric(8,2); v_line int; b uuid := gen_random_uuid(); v_desc text;
begin
  select * into p from core.players where id = p_player and status = 'active';
  if p.id is null then raise exception 'player not active' using errcode = '42501'; end if;
  select * into m from feed.markets where id = p_market for update;
  if m.status <> 'open' then raise exception 'market %', m.status using errcode = 'P0001', hint = 'suspended'; end if;
  if m.version <> p_seen_version then raise exception 'rate changed' using errcode = 'P0001', hint = 'rate_changed'; end if;
  select * into e from feed.events where id = m.event_id;
  select * into st from core.org_settings where org_id = p.org_id;
  select * into og from catalog.org_games where org_id = p.org_id and game_id = m.game_id;
  if og.enabled is false then raise exception 'game not enabled for this org' using errcode = '42501'; end if;
  if p_stake < coalesce(og.min_stake, st.min_stake) or p_stake > coalesce(og.max_stake, st.max_stake) then
    raise exception 'stake outside limits' using errcode = '22023';
  end if;
  if m.kind in ('match_odds', 'casino') then
    v_odds := (m.selections ->> p_side)::numeric;
    if v_odds is null then raise exception 'unknown selection %', p_side; end if;
    v_desc := e.title || ', ' || m.name || ': ' || p_side || ' @ ' || v_odds;
  else
    if p_side = 'yes' then v_line := m.yes_line; v_odds := 1 + m.yes_rate / 100.0;
    elsif p_side = 'no' then v_line := m.no_line; v_odds := 1 + m.no_rate / 100.0;
    else raise exception 'side must be yes or no'; end if;
    v_desc := e.title || ', ' || m.name || ': ' || initcap(p_side) || ' ' || v_line;
  end if;
  select id into pw from core.wallets where owner_type = 'player' and owner_id = p.id;
  select id into hw from core.wallets where org_id = p.org_id and owner_type = 'house';
  perform core._move(p.org_id, 'bet_stake', pw, hw, p_stake, p_key, 'player', p.id, 'game_stake', 'stake_received',
                     v_desc, e.game_type_id, e.game_id, e.id, b, p_at => p_at);
  insert into bets.bets (id, org_id, player_id, manager_id, game_type_id, game_id, event_id, market_id, side, line, odds,
                         stake, potential_return, placed_at)
  values (b, p.org_id, p.id, p.manager_id, e.game_type_id, e.game_id, e.id, m.id, p_side, v_line, v_odds,
          p_stake, floor(p_stake * v_odds), p_at);
  update feed.markets set matched_stake = matched_stake + p_stake where id = m.id;
  return b;
end $$;

create or replace function bets.settle_bet(p_bet uuid, p_outcome bets.bet_status, p_at timestamptz default now())
returns bigint language plpgsql as $$
declare bt bets.bets; pw uuid; hw uuid; pay bigint := 0; d text;
begin
  select * into bt from bets.bets where id = p_bet and status = 'open' for update;
  if bt.id is null then return 0; end if;
  select id into pw from core.wallets where owner_type = 'player' and owner_id = bt.player_id;
  select id into hw from core.wallets where org_id = bt.org_id and owner_type = 'house';
  select description into d from core.ledger_entries where bet_id = bt.id and entry_type = 'game_stake' limit 1;
  if p_outcome = 'won' then
    pay := bt.potential_return;
    perform core._move(bt.org_id, 'bet_win', hw, pw, pay, 'win:' || bt.id, 'system', null, 'payout_made', 'game_win',
                       d, bt.game_type_id, bt.game_id, bt.event_id, bt.id, p_at => p_at);
  elsif p_outcome = 'void' then
    pay := bt.stake;
    perform core._move(bt.org_id, 'bet_refund', hw, pw, pay, 'refund:' || bt.id, 'system', null, 'payout_made', 'game_refund',
                       d, bt.game_type_id, bt.game_id, bt.event_id, bt.id, p_at => p_at);
  end if;
  update bets.bets set status = p_outcome, payout = pay, settled_at = p_at where id = bt.id and placed_at = bt.placed_at;
  return pay;
end $$;

-- Session/fancy: Yes wins at the line or more, No wins below it. Null runs voids the market.
-- Selection markets: p_winners names the winning selections (roulette can have several); null voids.
create or replace function bets.settle_market(p_market uuid, p_runs int default null, p_winners text[] default null,
                                              p_at timestamptz default now())
returns int language plpgsql as $$
declare m feed.markets; bt bets.bets; n int := 0; staked bigint := 0; paid bigint := 0; o bets.bet_status; void boolean;
begin
  select * into m from feed.markets where id = p_market for update;
  void := (m.kind in ('session', 'fancy') and p_runs is null) or (m.kind in ('match_odds', 'casino') and p_winners is null);
  for bt in select * from bets.bets where market_id = p_market and status = 'open' loop
    if void then o := 'void';
    elsif m.kind in ('session', 'fancy') then
      o := case when (bt.side = 'yes' and p_runs >= bt.line) or (bt.side = 'no' and p_runs < bt.line) then 'won' else 'lost' end;
    else o := case when bt.side = any(p_winners) then 'won' else 'lost' end;
    end if;
    paid := paid + bets.settle_bet(bt.id, o, p_at);
    staked := staked + bt.stake; n := n + 1;
  end loop;
  update feed.markets set status = case when void then 'void' else 'settled' end::feed.market_status,
         result = jsonb_build_object('runs', p_runs, 'winners', to_jsonb(p_winners)), settled_at = p_at, version = version + 1, updated_at = p_at
   where id = p_market;
  insert into bets.settlements (market_id, result, settled_at, bets_count, total_staked, total_paid)
  values (p_market, jsonb_build_object('runs', p_runs, 'winners', to_jsonb(p_winners)), p_at, n, staked, paid);
  return n;
end $$;

-- ---------- views ----------
-- The player's one ledger (Transactions page)
create or replace view core.player_ledger as
select p.id as player_id, p.org_id, l.created_at, l.entry_type, l.amount, l.balance_after, l.description,
       gt.name as game_type, g.name as game, e.title as event, l.bet_id
  from core.ledger_entries l
  join core.wallets w on w.id = l.wallet_id and w.owner_type = 'player'
  join core.players p on p.id = w.owner_id
  left join catalog.game_types gt on gt.id = l.game_type_id
  left join catalog.games g on g.id = l.game_id
  left join feed.events e on e.id = l.event_id;

-- Earnings per game: grouped by game type, game and event
create or replace view bets.player_game_summary as
select b.player_id, b.org_id, gt.name as game_type, g.name as game, e.id as event_id, e.title as event, e.start_at,
       count(*) as bets_count, sum(b.stake) as staked, sum(b.payout) as returned, sum(b.payout) - sum(b.stake) as net,
       count(*) filter (where b.status = 'open') as open_bets
  from bets.bets b
  join catalog.game_types gt on gt.id = b.game_type_id
  join catalog.games g on g.id = b.game_id
  join feed.events e on e.id = b.event_id
 group by b.player_id, b.org_id, gt.name, g.name, e.id, e.title, e.start_at;

-- Admin players list: credits next to each player
create or replace view core.player_list as
select p.id, p.org_id, p.manager_id, p.username, p.display_name, p.email, p.status, w.balance as credits, p.last_login_at, p.created_at
  from core.players p join core.wallets w on w.owner_type = 'player' and w.owner_id = p.id;

-- Daily report per org (managers see their slice through manager_id)
create or replace view core.report_daily as
select org_id, manager_id, date_trunc('day', placed_at)::date as day, count(*) as bets, sum(stake) as staked,
       sum(payout) as paid, sum(stake) - sum(payout) as house_net
  from bets.bets group by org_id, manager_id, date_trunc('day', placed_at)::date;

-- Recomputes every balance from the ledger. Should return no rows.
create or replace function core.balance_mismatches()
returns table (wallet_id uuid, stored bigint, from_ledger bigint) language sql stable as $$
  select w.id, w.balance, coalesce(sum(l.amount), 0)
    from core.wallets w left join core.ledger_entries l on l.wallet_id = w.id
   group by w.id, w.balance having w.balance <> coalesce(sum(l.amount), 0);
$$;
