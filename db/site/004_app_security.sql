-- PlayPitch site: database roles, Row-Level Security and the functions the site app and control API call.
-- Plan v2, "Stopping fake or hacked credit" and "Row-Level Security".
--
-- Two login roles (set their passwords outside migrations: alter role ... password '...'):
--   playpitch_web      the public site and admin panel. Cannot mint credits, cannot write wallets or ledger rows directly,
--                      and sees only the org of the request (and a manager only their own players).
--   playpitch_control  the separate control API process. The only role that may call core.su_apply.

do $$ begin
  if not exists (select 1 from pg_roles where rolname = 'playpitch_web') then create role playpitch_web login; end if;
  if not exists (select 1 from pg_roles where rolname = 'playpitch_control') then create role playpitch_control login bypassrls; end if;
end $$;

-- ---------- request context ----------
-- The web app sets these per transaction with set_config(..., true):
--   app.org_id    the org found from the request's domain
--   app.role      anon, player, owner, admin or manager
--   app.actor_id  the signed-in staff or player id
create or replace function core.ctx_org() returns uuid language sql stable as
  $$ select nullif(current_setting('app.org_id', true), '')::uuid $$;
create or replace function core.ctx_role() returns text language sql stable as
  $$ select coalesce(nullif(current_setting('app.role', true), ''), 'anon') $$;
create or replace function core.ctx_actor() returns uuid language sql stable as
  $$ select nullif(current_setting('app.actor_id', true), '')::uuid $$;
-- is_web: the connection belongs to the site app. web_direct: the statement runs with the site app's own rights,
-- not inside one of the vetted security-definer functions below (triggers use this one).
create or replace function core.is_web() returns boolean language sql stable as
  $$ select session_user = 'playpitch_web' $$;
create or replace function core.web_direct() returns boolean language sql stable as
  $$ select current_user = 'playpitch_web' $$;

-- True when an update changes only sign-in bookkeeping (failed tries, lock, last sign-in).
create or replace function core.only_login_fields(o jsonb, n jsonb) returns boolean language sql immutable as $$
  select (o - array['failed_logins', 'locked_until', 'last_login_at', 'updated_at'])
       = (n - array['failed_logins', 'locked_until', 'last_login_at', 'updated_at'])
$$;

-- ---------- extra tables ----------
-- Control API replay guard for calls that are not credit pushes (credit pushes use core.su_inbound.nonce).
create table core.control_nonces (
  nonce        text primary key,
  received_at  timestamptz not null default now()
);

-- Who reset whose password, so a temporary password is traceable.
alter table core.players add column password_set_by uuid references core.staff;
alter table core.staff add column password_set_by uuid references core.staff;
create index staff_org_role_idx on core.staff (org_id, role);
create index players_org_status_idx on core.players (org_id, status);

-- ---------- tighter rules for the web role ----------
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
  if tg_op = 'INSERT' and core.web_direct() then
    -- Owners come only from the SU, through the control API. Staff are created by the signed-in staff member.
    if new.role = 'owner' then raise exception 'owners are created by the SU only' using errcode = '42501'; end if;
    if new.parent_id is distinct from core.ctx_actor() then raise exception 'staff must be created by the signed-in user' using errcode = '42501'; end if;
  end if;
  if tg_op = 'UPDATE' and (new.org_id <> old.org_id or new.role <> old.role) then
    raise exception 'org and role cannot be changed' using errcode = '42501';
  end if;
  if tg_op = 'UPDATE' and core.web_direct() and not core.only_login_fields(to_jsonb(old), to_jsonb(new)) then
    if core.ctx_role() not in ('owner', 'admin', 'manager') then raise exception 'not allowed' using errcode = '42501'; end if;
    if old.id <> core.ctx_actor() then
      if old.role = 'owner' then raise exception 'the owner changes their own account only' using errcode = '42501'; end if;
      if old.role = 'admin' and core.ctx_role() <> 'owner' then raise exception 'only the owner can change an admin' using errcode = '42501'; end if;
      if old.role = 'manager' and core.ctx_role() not in ('owner', 'admin') then raise exception 'not allowed' using errcode = '42501'; end if;
    end if;
  end if;
  return new;
end $$;

create or replace function core.player_check() returns trigger language plpgsql as $$
declare c core.staff; m core.staff;
begin
  if tg_op = 'INSERT' and core.web_direct() and new.created_by is distinct from core.ctx_actor() then
    raise exception 'players must be created by the signed-in staff member' using errcode = '42501';
  end if;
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
  if tg_op = 'UPDATE' and core.web_direct() and not core.only_login_fields(to_jsonb(old), to_jsonb(new)) then
    if core.ctx_role() = 'anon' then raise exception 'not allowed' using errcode = '42501'; end if;
    if core.ctx_role() = 'manager' and new.manager_id is distinct from old.manager_id then
      raise exception 'a manager cannot reassign players' using errcode = '42501';
    end if;
    -- A player may change only their own profile fields and password.
    if core.ctx_role() = 'player' and (to_jsonb(old) - array['display_name', 'phone', 'avatar_url', 'password_hash', 'must_change_password', 'updated_at'])
         <> (to_jsonb(new) - array['display_name', 'phone', 'avatar_url', 'password_hash', 'must_change_password', 'updated_at']) then
      raise exception 'a player can change only their profile and password' using errcode = '42501';
    end if;
  end if;
  return new;
end $$;

-- New players and managers get their wallet from this trigger, which runs as its owner: the web role cannot insert wallets.
alter function core.create_wallet() security definer set search_path = core, pg_temp;
alter function core.org_after_insert() security definer set search_path = core, pg_temp;

-- ---------- credit moves: definer functions with their own checks ----------
-- staff_transfer now runs as its owner (so the web role needs no write access to wallets or the ledger),
-- and a web caller can only act as the signed-in staff member.
alter function core.staff_transfer(uuid, text, uuid, text, bigint, text, text, timestamptz) security definer set search_path = core, pg_temp;
create or replace function core.web_staff_transfer(p_target_type text, p_target uuid, p_direction text, p_amount bigint,
                                                   p_key text, p_note text default null)
returns uuid language plpgsql security definer set search_path = core, pg_temp as $$
declare s uuid := core.ctx_actor();
begin
  if s is null or core.ctx_role() not in ('owner', 'admin', 'manager') then raise exception 'sign in as staff' using errcode = '42501'; end if;
  if not exists (select 1 from core.staff where id = s and org_id = core.ctx_org()) then raise exception 'wrong org' using errcode = '42501'; end if;
  return core.staff_transfer(s, p_target_type, p_target, p_direction, p_amount, p_key, p_note);
end $$;

-- Soft-deletes a player and returns any credits to the org wallet with a ledger row.
-- p_by_staff null means the player deleted their own account.
create or replace function core.close_player(p_player uuid, p_by_staff uuid default null)
returns bigint language plpgsql security definer set search_path = core, pg_temp as $$
declare p core.players; s core.staff; pw core.wallets; ow uuid; bal bigint;
begin
  select * into p from core.players where id = p_player for update;
  if p.id is null or p.status = 'deleted' then raise exception 'player not found' using errcode = '42501'; end if;
  if core.is_web() then
    if p.org_id is distinct from core.ctx_org() then raise exception 'wrong org' using errcode = '42501'; end if;
    if p_by_staff is null and (core.ctx_role() <> 'player' or core.ctx_actor() <> p.id) then raise exception 'not allowed' using errcode = '42501'; end if;
    if p_by_staff is not null and (core.ctx_actor() <> p_by_staff or core.ctx_role() not in ('owner', 'admin')) then
      raise exception 'only the owner or an admin can delete players' using errcode = '42501';
    end if;
  end if;
  if p_by_staff is not null then
    select * into s from core.staff where id = p_by_staff and status = 'active';
    if s.id is null or s.org_id <> p.org_id or s.role not in ('owner', 'admin') then raise exception 'not allowed' using errcode = '42501'; end if;
  end if;
  if exists (select 1 from bets.bets where player_id = p.id and status = 'open') then
    raise exception 'this player has open bets; wait until they settle' using errcode = '23514';
  end if;
  select * into pw from core.wallets where owner_type = 'player' and owner_id = p.id for update;
  select id into ow from core.wallets where org_id = p.org_id and owner_type = 'org';
  bal := pw.balance;
  if bal > 0 then
    perform core._move(p.org_id, 'account_closed', pw.id, ow, bal, 'close:' || p.id, case when p_by_staff is null then 'player' else 'staff' end,
                       coalesce(p_by_staff, p.id), 'account_closed', 'credits_taken_back', 'Account closed');
  end if;
  update core.players set status = 'deleted', deleted_at = now(), updated_at = now(),
         email = 'deleted+' || p.id || '@invalid', username = 'deleted_' || substr(replace(p.id::text, '-', ''), 1, 20),
         display_name = 'Deleted player', phone = null, avatar_url = null, notes = null
   where id = p.id;
  update core.auth_sessions set revoked_at = now() where subject_type = 'player' and subject_id = p.id and revoked_at is null;
  insert into core.audit_log (org_id, actor_type, actor_id, action, target_type, target_id, details)
  values (p.org_id, case when p_by_staff is null then 'player' else 'staff' end, coalesce(p_by_staff, p.id),
          'player_deleted', 'player', p.id, jsonb_build_object('returned', bal));
  return bal;
end $$;

-- The control API's org upsert (same id as on the SU).
create or replace function core.control_upsert_org(p_id uuid, p_slug text, p_name text, p_status core.org_status, p_domain text)
returns void language plpgsql as $$
begin
  insert into core.orgs (id, slug, name, status) values (p_id, lower(p_slug), p_name, p_status)
  on conflict (id) do update set name = excluded.name, status = excluded.status;
  if p_domain is not null then
    delete from core.org_domains where org_id = p_id and is_primary and domain <> lower(p_domain);
    insert into core.org_domains (domain, org_id, is_primary) values (lower(p_domain), p_id, true)
    on conflict (domain) do update set is_primary = true where core.org_domains.org_id = p_id;
  end if;
end $$;

-- ---------- privileges ----------
revoke all on all functions in schema core, bets, feed from public;
revoke all on schema core, catalog, feed, bets from public;
grant usage on schema core, catalog, feed, bets to playpitch_web, playpitch_control;

-- Web: read most things, write people, settings, sessions and audit; money only through definer functions.
grant select on all tables in schema core, catalog, feed, bets to playpitch_web;
revoke select on core.installation_settings, core.su_inbound, core.control_nonces from playpitch_web;
grant insert, update on core.players, core.staff, core.auth_sessions, core.org_settings to playpitch_web;
grant insert, update, delete on catalog.org_games to playpitch_web;
grant insert on core.audit_log to playpitch_web;
grant execute on function core.ctx_org(), core.ctx_role(), core.ctx_actor(), core.is_web(), core.web_direct(),
  core.web_staff_transfer(text, uuid, text, bigint, text, text), core.close_player(uuid, uuid),
  core.balance_mismatches() to playpitch_web;
-- Trigger functions run as the table owner's caller; they need execute too.
grant execute on function core.staff_check(), core.player_check(), core.create_wallet(), core.org_after_insert(),
  core.only_login_fields(jsonb, jsonb) to playpitch_web, playpitch_control;

-- Control: orgs, the first owner, SU credits, status.
grant select, insert, update on core.orgs, core.org_domains, core.org_settings, core.staff, core.wallets, core.su_inbound,
  core.control_nonces to playpitch_control;
grant delete on core.org_domains, core.control_nonces to playpitch_control;
grant select on core.installation_settings, core.players to playpitch_control;
grant select, insert on core.transfers, core.ledger_entries, core.audit_log to playpitch_control;
grant execute on function core.su_apply(uuid, bigint, text, bigint, text, text, text, timestamptz),
  core._move(uuid, core.transfer_kind, uuid, uuid, bigint, text, text, uuid, core.entry_type, core.entry_type, text, uuid, uuid, uuid, uuid, bigint, timestamptz),
  core.control_upsert_org(uuid, text, text, core.org_status, text), core.ctx_org(), core.ctx_role(), core.ctx_actor(), core.is_web(),
  core.web_direct() to playpitch_control;
grant usage on all sequences in schema core to playpitch_web, playpitch_control;

-- ---------- Row-Level Security ----------
alter table core.players enable row level security;
alter table core.staff enable row level security;
alter table core.wallets enable row level security;
alter table core.transfers enable row level security;
alter table core.ledger_entries enable row level security;
alter table core.auth_sessions enable row level security;
alter table core.audit_log enable row level security;
alter table core.org_settings enable row level security;
alter table catalog.org_games enable row level security;
alter table bets.bets enable row level security;
alter table bets.bet_requests enable row level security;

-- Players: owner and admin see the org; a manager only their own players; a player only themself.
-- anon (before sign-in) may look a player up in the request's org to check a password.
create policy org_players on core.players for all to playpitch_web
  using (org_id = core.ctx_org() and (
    core.ctx_role() in ('owner', 'admin', 'anon')
    or (core.ctx_role() = 'manager' and manager_id = core.ctx_actor())
    or (core.ctx_role() = 'player' and id = core.ctx_actor())))
  with check (org_id = core.ctx_org());

create policy org_staff on core.staff for all to playpitch_web
  using (org_id = core.ctx_org() and core.ctx_role() <> 'player')
  with check (org_id = core.ctx_org());

-- Wallets and ledger: the org; a manager sees their own float and their players' wallets; a player only their own.
create policy org_wallets on core.wallets for all to playpitch_web
  using (org_id = core.ctx_org() and (
    core.ctx_role() in ('owner', 'admin')
    or (core.ctx_role() = 'manager' and (owner_id = core.ctx_actor()
        or (owner_type = 'player' and exists (select 1 from core.players p where p.id = owner_id and p.manager_id = core.ctx_actor()))))
    or (core.ctx_role() = 'player' and owner_type = 'player' and owner_id = core.ctx_actor())))
  with check (org_id = core.ctx_org());

create policy org_ledger on core.ledger_entries for select to playpitch_web
  using (org_id = core.ctx_org() and exists (select 1 from core.wallets w where w.id = wallet_id));  -- inherits the wallet policy

create policy org_transfers on core.transfers for select to playpitch_web
  using (org_id = core.ctx_org() and (core.ctx_role() in ('owner', 'admin')
    or exists (select 1 from core.wallets w where w.id in (from_wallet, to_wallet))));

create policy org_sessions on core.auth_sessions for all to playpitch_web
  using (org_id = core.ctx_org()) with check (org_id = core.ctx_org());

create policy org_audit on core.audit_log for all to playpitch_web
  using (org_id = core.ctx_org() and core.ctx_role() in ('owner', 'admin')) with check (org_id = core.ctx_org());

create policy org_settings_read on core.org_settings for select to playpitch_web using (org_id = core.ctx_org());
create policy org_settings_write on core.org_settings for update to playpitch_web
  using (org_id = core.ctx_org() and core.ctx_role() = 'owner') with check (org_id = core.ctx_org());
create policy org_settings_insert on core.org_settings for insert to playpitch_web with check (false);

create policy org_games_read on catalog.org_games for select to playpitch_web using (org_id = core.ctx_org());
create policy org_games_write on catalog.org_games for all to playpitch_web
  using (org_id = core.ctx_org() and core.ctx_role() = 'owner') with check (org_id = core.ctx_org() and core.ctx_role() = 'owner');

create policy org_bets on bets.bets for select to playpitch_web
  using (org_id = core.ctx_org() and (
    core.ctx_role() in ('owner', 'admin')
    or (core.ctx_role() = 'manager' and manager_id = core.ctx_actor())
    or (core.ctx_role() = 'player' and player_id = core.ctx_actor())));

create policy org_bet_requests on bets.bet_requests for select to playpitch_web
  using (org_id = core.ctx_org() and (core.ctx_role() in ('owner', 'admin') or player_id = core.ctx_actor()));

-- Views read through the caller's policies, not the view owner's.
alter view core.player_ledger set (security_invoker = true);
alter view core.player_list set (security_invoker = true);
alter view core.report_daily set (security_invoker = true);
alter view bets.player_game_summary set (security_invoker = true);
