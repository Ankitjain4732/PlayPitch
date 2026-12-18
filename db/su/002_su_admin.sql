-- PlayPitch SU control plane, additions for the SU admin panel (plan v2).

-- Remember which ledger row undid a push that the site refused for good.
alter table su.credit_push_outbox add column reversal_ledger_id bigint references su.credit_ledger;
create index outbox_status_idx on su.credit_push_outbox (status, updated_at desc);
create index audit_created_idx on su.su_audit_log (created_at desc);
create index sessions_admin_idx on su.su_sessions (admin_id) where revoked_at is null;

-- Same as 001, plus the optional per-org daily cap on credits sent.
create or replace function su.send_credits(p_org uuid, p_direction su.direction, p_amount bigint, p_key text,
                                           p_note text, p_admin uuid, p_at timestamptz default now())
returns su.credit_ledger language plpgsql as $$
declare
  o su.installation_orgs;
  i su.installations;
  r su.credit_ledger;
  nb bigint;
  sent_today bigint;
begin
  select * into r from su.credit_ledger where idempotency_key = p_key;
  if found then return r; end if;
  select * into o from su.installation_orgs where id = p_org for update;
  if not found then raise exception 'org % not found', p_org; end if;
  select * into i from su.installations where id = o.installation_id for update;
  if i.status <> 'active' or o.status <> 'active' then raise exception 'site or org is not active' using errcode = '42501'; end if;
  if p_direction = 'credit' and o.daily_push_cap is not null then
    select coalesce(sum(amount), 0) into sent_today from su.credit_ledger
     where org_id = o.id and direction = 'credit' and created_at >= date_trunc('day', p_at);
    if sent_today + p_amount > o.daily_push_cap then
      raise exception 'daily cap of % reached (% already sent today)', o.daily_push_cap, sent_today using errcode = '23514';
    end if;
  end if;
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

-- The site refused a push for good: write the opposite ledger row (no new push, the site never applied it)
-- and mark the job failed. Runs once per job.
create or replace function su.reverse_push(p_outbox uuid, p_reason text)
returns su.credit_ledger language plpgsql as $$
declare
  j su.credit_push_outbox;
  l su.credit_ledger;
  o su.installation_orgs;
  r su.credit_ledger;
  nb bigint;
begin
  select * into j from su.credit_push_outbox where id = p_outbox for update;
  if not found then raise exception 'push % not found', p_outbox; end if;
  if j.reversal_ledger_id is not null then
    select * into r from su.credit_ledger where id = j.reversal_ledger_id; return r;
  end if;
  if j.status = 'applied' then raise exception 'push was applied; cannot reverse' using errcode = '42501'; end if;
  select * into l from su.credit_ledger where id = j.ledger_id;
  select * into o from su.installation_orgs where id = l.org_id for update;
  nb := o.credit_balance + case when l.direction = 'credit' then -l.amount else l.amount end;
  if nb < 0 then raise exception 'reversal would take org balance below zero' using errcode = '23514'; end if;
  update su.installation_orgs set credit_balance = nb, updated_at = now() where id = o.id;
  update su.installations set credit_balance = credit_balance + (nb - o.credit_balance), updated_at = now() where id = o.installation_id;
  insert into su.credit_ledger (installation_id, org_id, direction, amount, balance_after, idempotency_key, note, created_by)
  values (l.installation_id, l.org_id, case when l.direction = 'credit' then 'debit' else 'credit' end::su.direction,
          l.amount, nb, 'reversal:' || l.idempotency_key, 'Reversal of ledger #' || l.id || ': ' || p_reason, null)
  returning * into r;
  update su.credit_push_outbox set status = 'failed', reversal_ledger_id = r.id, last_error = p_reason, updated_at = now()
   where id = j.id;
  insert into su.su_audit_log (action, target_type, target_id, details)
  values ('push_reversed', 'org', l.org_id, jsonb_build_object('ledger_id', l.id, 'reversal_ledger_id', r.id, 'reason', p_reason));
  return r;
end $$;
