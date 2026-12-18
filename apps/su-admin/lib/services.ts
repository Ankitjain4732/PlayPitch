// Everything the SU panel reads and writes. Route handlers call these; pages read through them too.
import { randomBytes, randomUUID } from 'node:crypto';
import { audit } from './audit';
import { one, q, tx } from './db';
import { HttpError } from './http';
import { encrypt } from './secrets';
import { callSite } from './site-client';
import { newHmacSecret, newKeyId } from './signing';
import { hashPassword } from './password';

export const PAGE = 25;

// ---------- dashboard ----------
export async function dashboard() {
  return one(`
    select
      (select coalesce(sum(case when direction = 'credit' then amount else -amount end), 0) from su.credit_ledger)::bigint as net_issued,
      (select coalesce(sum(amount), 0) from su.credit_ledger where direction = 'credit')::bigint as total_credited,
      (select count(*) from su.installations where status = 'active')::int as active_sites,
      (select count(*) from su.installations)::int as all_sites,
      (select count(*) from su.installation_orgs o join su.installations i on i.id = o.installation_id
        where o.status = 'active' and i.status = 'active')::int as active_orgs,
      (select count(*) from su.credit_push_outbox where status = 'failed' and reversal_ledger_id is null)::int as failed_pushes,
      (select count(*) from su.credit_push_outbox where status in ('pending', 'sent'))::int as pending_pushes,
      (select count(*) from su.installations where status = 'active'
        and (last_seen_at is null or last_seen_at < now() - interval '10 minutes'))::int as stale_sites,
      (select count(*) from su.installation_orgs o where o.last_reported_balance is not null
        and o.last_reported_balance <> o.credit_balance and not exists (
          select 1 from su.credit_push_outbox j join su.credit_ledger l on l.id = j.ledger_id
           where l.org_id = o.id and j.status in ('pending', 'sent')))::int as mismatched_orgs`);
}

export async function staleSites() {
  return q(`select id, name, domain, last_seen_at from su.installations
             where status = 'active' and (last_seen_at is null or last_seen_at < now() - interval '10 minutes')
             order by last_seen_at nulls first limit 10`);
}

export async function mismatchedOrgs() {
  return q(`select o.id, o.name, o.installation_id, i.name as site_name, o.credit_balance, o.last_reported_balance, o.last_seen_at
              from su.installation_orgs o join su.installations i on i.id = o.installation_id
             where o.last_reported_balance is not null and o.last_reported_balance <> o.credit_balance
               and not exists (select 1 from su.credit_push_outbox j join su.credit_ledger l on l.id = j.ledger_id
                                where l.org_id = o.id and j.status in ('pending', 'sent'))
             order by abs(o.last_reported_balance - o.credit_balance) desc limit 10`);
}

// ---------- installations ----------
const SITE_COLS = `i.id, i.name, i.domain::text, i.api_base_url, i.key_id, i.status, i.credit_balance, i.last_reported_balance,
  i.last_seen_at, i.last_reconciled_at, i.secret_rotated_at, i.contact_name, i.contact_email::text, i.notes, i.created_at, i.updated_at`;

export async function listInstallations(search: string, page: number) {
  const like = `%${search.replace(/[\\%_]/g, (m) => '\\' + m)}%`;
  const rows = await q(
    `select ${SITE_COLS}, (select count(*) from su.installation_orgs o where o.installation_id = i.id)::int as org_count,
            count(*) over ()::int as total
       from su.installations i
      where $1 = '' or i.name ilike $2 or i.domain::text ilike $2
      order by i.created_at desc limit $3 offset $4`, [search, like, PAGE, (page - 1) * PAGE]);
  return { rows, total: rows[0]?.total ?? 0, page, pageSize: PAGE };
}

export async function getInstallation(id: string) {
  const site = await one(`select ${SITE_COLS} from su.installations i where i.id = $1`, [id]);
  if (!site) throw new HttpError(404, 'Site not found.');
  return site;
}

export async function createInstallation(adminId: string, ip: string | null, input: {
  name: string; domain: string; api_base_url: string; contact_name?: string | null; contact_email?: string | null; notes?: string | null;
}) {
  const keyId = newKeyId();
  const secret = newHmacSecret();
  const row = await one(
    `insert into su.installations (name, domain, api_base_url, key_id, hmac_secret, contact_name, contact_email, notes, created_by)
     values ($1, lower($2), $3, $4, $5, $6, $7, $8, $9) returning id`,
    [input.name, input.domain, input.api_base_url, keyId, encrypt(secret), input.contact_name ?? null,
     input.contact_email ?? null, input.notes ?? null, adminId]);
  await audit(adminId, 'site_created', 'installation', row.id, { name: input.name, domain: input.domain }, ip);
  // The secret leaves the SU only here, once.
  return { id: row.id as string, key_id: keyId, hmac_secret: secret };
}

export async function updateInstallation(adminId: string, ip: string | null, id: string, input: Partial<{
  name: string; domain: string; api_base_url: string; contact_name: string | null; contact_email: string | null; notes: string | null;
}>) {
  await getInstallation(id);
  const cols = Object.entries(input).filter(([, v]) => v !== undefined);
  if (!cols.length) return getInstallation(id);
  const sets = cols.map(([k], n) => `${k} = ${k === 'domain' ? `lower($${n + 2})` : `$${n + 2}`}`).join(', ');
  await q(`update su.installations set ${sets}, updated_at = now() where id = $1`, [id, ...cols.map(([, v]) => v)]);
  await audit(adminId, 'site_updated', 'installation', id, Object.fromEntries(cols), ip);
  return getInstallation(id);
}

const STATUS_MOVES: Record<string, string[]> = {
  pending: ['active', 'retired'],
  active: ['suspended', 'retired'],
  suspended: ['active', 'retired'],
  retired: [],
};

export async function setInstallationStatus(adminId: string, ip: string | null, id: string, status: string) {
  const site = await getInstallation(id);
  if (!STATUS_MOVES[site.status]?.includes(status)) throw new HttpError(409, `A ${site.status} site cannot become ${status}.`);
  await q(`update su.installations set status = $2, updated_at = now() where id = $1`, [id, status]);
  await audit(adminId, `site_${status === 'active' ? 'activated' : status}`, 'installation', id, { from: site.status }, ip);
  return getInstallation(id);
}

export async function rotateSecret(adminId: string, ip: string | null, id: string) {
  const secret = newHmacSecret();
  const r = await one(
    `update su.installations set prev_hmac_secret = hmac_secret, hmac_secret = $2, secret_rotated_at = now(), updated_at = now()
      where id = $1 and status <> 'retired' returning key_id`, [id, encrypt(secret)]);
  if (!r) throw new HttpError(404, 'Site not found or retired.');
  await audit(adminId, 'secret_rotated', 'installation', id, {}, ip);
  return { key_id: r.key_id as string, hmac_secret: secret, previous_valid_until: new Date(Date.now() + 24 * 3600e3).toISOString() };
}

// ---------- orgs ----------
const ORG_COLS = `o.id, o.installation_id, o.name, o.slug::text, o.primary_domain::text, o.status, o.credit_balance,
  o.last_reported_balance, o.last_seen_at, o.daily_push_cap, o.created_at, o.updated_at`;

export async function listOrgs(installationId: string) {
  return q(`select ${ORG_COLS} from su.installation_orgs o where o.installation_id = $1 order by o.name`, [installationId]);
}

export async function getOrg(installationId: string, orgId: string) {
  const org = await one(`select ${ORG_COLS}, i.name as site_name, i.status as site_status
                           from su.installation_orgs o join su.installations i on i.id = o.installation_id
                          where o.installation_id = $1 and o.id = $2`, [installationId, orgId]);
  if (!org) throw new HttpError(404, 'Org not found.');
  return org;
}

async function siteFor(installationId: string) {
  const s = await one(`select * from su.installations where id = $1`, [installationId]);
  if (!s) throw new HttpError(404, 'Site not found.');
  return s;
}

function siteError(status: number, data: any): never {
  throw new HttpError(502, `The site refused the call (${status}${data?.error ? `: ${String(data.error).slice(0, 200)}` : ''}).`);
}

/** Creates the org on the SU and, in the same transaction, on the site (same id). If the site call fails nothing is kept. */
export async function createOrg(adminId: string, ip: string | null, installationId: string, input: {
  name: string; slug: string; primary_domain?: string | null; daily_push_cap?: number | null;
}) {
  const site = await siteFor(installationId);
  if (site.status !== 'active') throw new HttpError(409, 'Activate the site first; orgs are created on the live site.');
  const id = randomUUID();
  return tx(async (c) => {
    await c.query(
      `insert into su.installation_orgs (id, installation_id, name, slug, primary_domain, daily_push_cap)
       values ($1, $2, $3, lower($4), lower($5), $6)`,
      [id, installationId, input.name, input.slug, input.primary_domain ?? null, input.daily_push_cap ?? null]);
    const r = await callSite(site, 'POST', '/api/control/v1/orgs', `org:${id}`,
      { id, name: input.name, slug: input.slug.toLowerCase(), primary_domain: input.primary_domain ?? null, status: 'active' })
      .catch((e) => { throw new HttpError(502, `Could not reach the site: ${(e as Error).message}`); });
    if (r.status < 200 || r.status >= 300) siteError(r.status, r.data);
    await audit(adminId, 'org_created', 'org', id, { installation_id: installationId, name: input.name, slug: input.slug }, ip, c);
    return { id };
  });
}

export async function updateOrg(adminId: string, ip: string | null, installationId: string, orgId: string, input: Partial<{
  name: string; status: 'active' | 'suspended'; daily_push_cap: number | null; primary_domain: string | null;
}>) {
  const before = await getOrg(installationId, orgId);
  const site = await siteFor(installationId);
  const cols = Object.entries(input).filter(([, v]) => v !== undefined);
  if (!cols.length) return before;
  return tx(async (c) => {
    const sets = cols.map(([k], n) => `${k} = ${k === 'primary_domain' ? `lower($${n + 2})` : `$${n + 2}`}`).join(', ');
    const { rows: [after] } = await c.query(
      `update su.installation_orgs set ${sets}, updated_at = now() where id = $1 returning name, slug::text, status, primary_domain::text`,
      [orgId, ...cols.map(([, v]) => v)]);
    // Name, status and domain live on the site too; the cap is the SU's own.
    if (input.name !== undefined || input.status !== undefined || input.primary_domain !== undefined) {
      if (site.status !== 'active') throw new HttpError(409, 'The site is not active, so the change cannot reach it.');
      const r = await callSite(site, 'POST', '/api/control/v1/orgs', `org:${orgId}:${Date.now()}`, { id: orgId, ...after })
        .catch((e) => { throw new HttpError(502, `Could not reach the site: ${(e as Error).message}`); });
      if (r.status < 200 || r.status >= 300) siteError(r.status, r.data);
    }
    await audit(adminId, 'org_updated', 'org', orgId, { changes: Object.fromEntries(cols) }, ip, c);
    return { ...before, ...after, daily_push_cap: input.daily_push_cap !== undefined ? input.daily_push_cap : before.daily_push_cap };
  });
}

/** Creates the org's first owner login on the site, with a temporary password shown once. */
export async function createOwner(adminId: string, ip: string | null, installationId: string, orgId: string,
                                  input: { email: string; name: string; phone?: string | null }) {
  const org = await getOrg(installationId, orgId);
  const site = await siteFor(installationId);
  if (site.status !== 'active' || org.status !== 'active') throw new HttpError(409, 'The site and org must be active.');
  const tempPassword = `${randomBytes(9).toString('base64url')}7a`;
  const r = await callSite(site, 'POST', `/api/control/v1/orgs/${orgId}/owner`, `owner:${orgId}:${input.email.toLowerCase()}`,
    { email: input.email.toLowerCase(), name: input.name, phone: input.phone ?? null, temp_password: tempPassword })
    .catch((e) => { throw new HttpError(502, `Could not reach the site: ${(e as Error).message}`); });
  if (r.status === 409) throw new HttpError(409, r.data?.error ?? 'This org already has an owner.');
  if (r.status < 200 || r.status >= 300) siteError(r.status, r.data);
  await audit(adminId, 'owner_created', 'org', orgId, { email: input.email.toLowerCase() }, ip);
  return { email: input.email.toLowerCase(), temp_password: tempPassword, staff_id: r.data?.staff_id ?? null };
}

// ---------- credits ----------
export async function sendCredits(adminId: string, ip: string | null, installationId: string, orgId: string,
                                  input: { direction: 'credit' | 'debit'; amount: number; note?: string | null; idempotency_key: string }) {
  await getOrg(installationId, orgId);
  const row = await one(`select * from su.send_credits($1, $2, $3, $4, $5, $6)`,
    [orgId, input.direction, input.amount, `su:${adminId}:${input.idempotency_key}`, input.note ?? null, adminId]);
  if (ip) await q(`update su.su_audit_log set ip = $1 where action like 'credit_%' and details->>'ledger_id' = $2 and ip is null`, [ip, String(row.id)]);
  const org = await getOrg(installationId, orgId);
  return { ledger: row, org };
}

export async function orgLedger(orgId: string, limit = 10) {
  return q(`select l.id, l.direction, l.amount, l.balance_after, l.note, l.created_at, a.email::text as by_email,
                   j.status as push_status, j.last_error as push_error
              from su.credit_ledger l
              left join su.su_admins a on a.id = l.created_by
              left join su.credit_push_outbox j on j.ledger_id = l.id
             where l.org_id = $1 order by l.id desc limit $2`, [orgId, Math.min(Math.max(limit, 1), 100)]);
}

export type LedgerFilter = { site?: string; org?: string; from?: string; to?: string; cursor?: number; limit?: number };

export async function ledger(f: LedgerFilter) {
  const limit = Math.min(Math.max(f.limit ?? 50, 1), 5000);
  return q(`select l.id, l.created_at, i.name as site_name, o.name as org_name, l.installation_id, l.org_id, l.direction, l.amount,
                   l.balance_after, l.note, l.idempotency_key, a.email::text as by_email, j.status as push_status
              from su.credit_ledger l
              join su.installations i on i.id = l.installation_id
              join su.installation_orgs o on o.id = l.org_id
              left join su.su_admins a on a.id = l.created_by
              left join su.credit_push_outbox j on j.ledger_id = l.id
             where ($1::uuid is null or l.installation_id = $1)
               and ($2::uuid is null or l.org_id = $2)
               and ($3::date is null or l.created_at >= $3::date)
               and ($4::date is null or l.created_at < $4::date + 1)
               and ($5::bigint is null or l.id < $5)
             order by l.id desc limit $6`,
    [f.site ?? null, f.org ?? null, f.from ?? null, f.to ?? null, f.cursor ?? null, limit]);
}

// ---------- outbox ----------
export async function outbox(status: string | null) {
  return q(`select j.id, j.status, j.attempts, j.next_attempt_at, j.response_code, j.last_error, j.site_txn_id, j.applied_at,
                   j.updated_at, j.reversal_ledger_id, l.id as ledger_id, l.direction, l.amount, l.created_at,
                   i.name as site_name, o.name as org_name, l.installation_id, l.org_id
              from su.credit_push_outbox j
              join su.credit_ledger l on l.id = j.ledger_id
              join su.installations i on i.id = j.installation_id
              join su.installation_orgs o on o.id = l.org_id
             where ($1::su.push_status is null and j.status <> 'applied') or j.status = $1::su.push_status
             order by j.updated_at desc limit 200`, [status]);
}

export async function retryPush(adminId: string, ip: string | null, id: string) {
  const r = await one(`update su.credit_push_outbox set status = 'pending', attempts = 0, next_attempt_at = now(), updated_at = now()
                        where id = $1 and status = 'failed' and reversal_ledger_id is null returning id`, [id]);
  if (!r) throw new HttpError(409, 'Only failed pushes that were not reversed can be retried.');
  await audit(adminId, 'push_retried', 'push', id, {}, ip);
  return { id };
}

// ---------- SU users ----------
export async function listUsers() {
  return q(`select id, email::text, name, status, totp_enabled, must_change_password, failed_logins, locked_until, last_login_at, created_at
              from su.su_admins order by created_at`);
}

export async function createUser(adminId: string, ip: string | null, input: { email: string; name: string }) {
  const temp = `${randomBytes(9).toString('base64url')}7a`;
  const r = await one(`insert into su.su_admins (email, name, password_hash, must_change_password) values ($1, $2, $3, true) returning id`,
    [input.email.toLowerCase(), input.name, await hashPassword(temp)]);
  await audit(adminId, 'su_user_created', 'admin', r.id, { email: input.email.toLowerCase() }, ip);
  return { id: r.id as string, email: input.email.toLowerCase(), temp_password: temp };
}

export async function updateUser(adminId: string, ip: string | null, id: string, input: { name?: string; status?: 'active' | 'suspended'; unlock?: boolean; reset_password?: boolean; reset_2fa?: boolean }) {
  if (id === adminId && (input.status === 'suspended' || input.reset_2fa)) throw new HttpError(409, 'You cannot do that to your own account.');
  const target = await one(`select id from su.su_admins where id = $1`, [id]);
  if (!target) throw new HttpError(404, 'User not found.');
  if (input.status === 'suspended') {
    const others = await one(`select count(*)::int as n from su.su_admins where status = 'active' and id <> $1`, [id]);
    if (!others?.n) throw new HttpError(409, 'Keep at least one active SU user.');
  }
  let temp: string | null = null;
  await tx(async (c) => {
    if (input.name !== undefined) await c.query(`update su.su_admins set name = $2, updated_at = now() where id = $1`, [id, input.name]);
    if (input.status) {
      await c.query(`update su.su_admins set status = $2, updated_at = now() where id = $1`, [id, input.status]);
      if (input.status === 'suspended') await c.query(`update su.su_sessions set revoked_at = now() where admin_id = $1 and revoked_at is null`, [id]);
    }
    if (input.unlock) await c.query(`update su.su_admins set failed_logins = 0, locked_until = null where id = $1`, [id]);
    if (input.reset_password) {
      temp = `${randomBytes(9).toString('base64url')}7a`;
      await c.query(`update su.su_admins set password_hash = $2, must_change_password = true, updated_at = now() where id = $1`, [id, await hashPassword(temp)]);
      await c.query(`update su.su_sessions set revoked_at = now() where admin_id = $1 and revoked_at is null`, [id]);
    }
    if (input.reset_2fa) {
      await c.query(`update su.su_admins set totp_secret = null, totp_enabled = false, updated_at = now() where id = $1`, [id]);
      await c.query(`update su.su_sessions set revoked_at = now() where admin_id = $1 and revoked_at is null`, [id]);
    }
    await audit(adminId, 'su_user_updated', 'admin', id, { ...input }, ip, c);
  });
  return { id, temp_password: temp };
}

// ---------- audit ----------
export async function auditLog(cursor: number | null, limit = 50) {
  return q(`select l.id, l.created_at, l.action, l.target_type, l.target_id, l.details, host(l.ip) as ip, a.email::text as admin_email
              from su.su_audit_log l left join su.su_admins a on a.id = l.admin_id
             where $1::bigint is null or l.id < $1
             order by l.id desc limit $2`, [cursor, Math.min(Math.max(limit, 1), 200)]);
}
