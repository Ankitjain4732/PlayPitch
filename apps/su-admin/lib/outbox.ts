// Delivers credit pushes to sites. Each job is claimed with FOR UPDATE SKIP LOCKED, so several workers can run.
// 2xx: applied. 4xx (except 408/429): the site refused it for good, so the SU writes a reversing ledger row.
// Anything else: retry after 10 s, 1 m, 5 m, 30 m, then failed (a person can press Retry; the site applies a key once).
import { pool, q } from './db';
import { callSite } from './site-client';

export const BACKOFF_SECONDS = [10, 60, 300, 1800];

type Job = {
  id: string; attempts: number; ledger_id: number; org_id: string; direction: 'credit' | 'debit'; amount: number;
  idempotency_key: string; note: string | null; api_base_url: string; key_id: string; hmac_secret: string;
  install_status: string;
};

export async function claimDue(limit = 10): Promise<Job[]> {
  const c = await pool().connect();
  try {
    await c.query('begin');
    const { rows } = await c.query<Job>(
      `select j.id, j.attempts, l.id as ledger_id, l.org_id, l.direction, l.amount, l.idempotency_key, l.note,
              i.api_base_url, i.key_id, i.hmac_secret, i.status as install_status
         from su.credit_push_outbox j
         join su.credit_ledger l on l.id = j.ledger_id
         join su.installations i on i.id = j.installation_id
        where j.status in ('pending', 'sent') and j.next_attempt_at <= now()
        order by j.next_attempt_at
        limit $1
        for update of j skip locked`, [limit]);
    // Mark as sent and push next_attempt_at out, so a crash mid-call is retried later rather than lost.
    for (const j of rows) {
      await c.query(`update su.credit_push_outbox set status = 'sent', attempts = attempts + 1,
                       next_attempt_at = now() + make_interval(secs => $2), updated_at = now() where id = $1`,
        [j.id, BACKOFF_SECONDS[Math.min(j.attempts, BACKOFF_SECONDS.length - 1)]]);
    }
    await c.query('commit');
    return rows.map((j) => ({ ...j, attempts: j.attempts + 1 }));
  } catch (e) {
    await c.query('rollback').catch(() => {});
    throw e;
  } finally {
    c.release();
  }
}

export async function deliver(j: Job): Promise<'applied' | 'retry' | 'failed' | 'reversed'> {
  if (j.install_status !== 'active') return retryOrFail(j, null, `site is ${j.install_status}`);
  let status = 0, data: any = null;
  try {
    ({ status, data } = await callSite(j, 'POST', `/api/control/v1/orgs/${j.org_id}/credits`, j.idempotency_key,
      { su_ledger_id: j.ledger_id, direction: j.direction, amount: j.amount, note: j.note }));
  } catch (e) {
    return retryOrFail(j, null, (e as Error).message.slice(0, 300));
  }
  if (status >= 200 && status < 300 && data?.site_txn_id) {
    await q(`update su.credit_push_outbox set status = 'applied', response_code = $2, site_txn_id = $3, last_error = null,
               applied_at = now(), updated_at = now() where id = $1`, [j.id, status, data.site_txn_id]);
    return 'applied';
  }
  const reason = `site answered ${status}: ${String(data?.error ?? '').slice(0, 200)}`;
  if (status >= 400 && status < 500 && status !== 408 && status !== 429) {
    await q(`update su.credit_push_outbox set response_code = $2 where id = $1`, [j.id, status]);
    await q(`select su.reverse_push($1, $2)`, [j.id, reason]);
    return 'reversed';
  }
  return retryOrFail(j, status || null, reason);
}

async function retryOrFail(j: Job, code: number | null, err: string) {
  const final = j.attempts > BACKOFF_SECONDS.length;
  await q(`update su.credit_push_outbox set status = $2, response_code = $3, last_error = $4, updated_at = now() where id = $1`,
    [j.id, final ? 'failed' : 'pending', code, err]);
  return final ? 'failed' : 'retry';
}

export async function runOnce(limit = 10) {
  const jobs = await claimDue(limit);
  const results = await Promise.all(jobs.map(deliver));
  return results;
}
