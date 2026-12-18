// Site -> SU, every minute: version and each org's balances, signed like SU -> site calls.
// The reported total is every wallet in the org (org, staff floats, players, house), which must equal what the SU sent.
import { z } from 'zod';
import { audit } from '@/lib/audit';
import { one, tx } from '@/lib/db';
import { errorResponse, HttpError, json } from '@/lib/http';
import { decrypt } from '@/lib/secrets';
import { verifySignature } from '@/lib/signing';

const Beat = z.object({
  version: z.string().max(50).optional(),
  orgs: z.array(z.object({
    org_id: z.string().uuid(),
    org_wallet_balance: z.number().int(),
    player_total: z.number().int().optional(),
    org_total: z.number().int(),
  })).max(1000),
});

export async function POST(req: Request) {
  try {
    const raw = await req.text();
    if (raw.length > 512 * 1024) throw new HttpError(413, 'Too large.');
    const keyId = req.headers.get('x-key-id') ?? '';
    const site = await one(`select * from su.installations where key_id = $1`, [keyId]);
    if (!site || !['active', 'suspended'].includes(site.status)) {
      await audit(null, 'heartbeat_refused', 'installation', site?.id ?? null, { key_id: keyId.slice(0, 40), reason: 'unknown key' });
      throw new HttpError(401, 'Refused.');
    }
    const path = new URL(req.url).pathname;
    let v = verifySignature(decrypt(site.hmac_secret), 'POST', path, req.headers, raw);
    const prevValid = site.prev_hmac_secret && site.secret_rotated_at && Date.now() - new Date(site.secret_rotated_at).getTime() < 24 * 3600e3;
    if (!v.ok && prevValid) v = verifySignature(decrypt(site.prev_hmac_secret), 'POST', path, req.headers, raw);
    if (!v.ok) {
      await audit(null, 'heartbeat_refused', 'installation', site.id, { reason: v.reason });
      throw new HttpError(401, 'Refused.');
    }
    const beat = Beat.parse(JSON.parse(raw));
    await tx(async (c) => {
      let total = 0;
      for (const o of beat.orgs) {
        const r = await c.query(`update su.installation_orgs set last_reported_balance = $3, last_seen_at = now()
                                  where id = $1 and installation_id = $2`, [o.org_id, site.id, o.org_total]);
        if (r.rowCount) total += o.org_total;
      }
      await c.query(`update su.installations set last_seen_at = now(), last_reported_balance = $2, last_reconciled_at = now()
                      where id = $1`, [site.id, total]);
    });
    return json({ ok: true, status: site.status });
  } catch (e) {
    if (e instanceof z.ZodError || e instanceof SyntaxError) return json({ error: 'Bad body.' }, 400);
    return errorResponse(e);
  }
}
