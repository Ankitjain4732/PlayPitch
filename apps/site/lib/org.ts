// Works out the org from the request's domain. Behind a proxy (TRUST_PROXY=true) X-Forwarded-Host wins.
import { headers } from 'next/headers';
import { cache } from 'react';
import { cone, one } from './db';
import { devMode } from './dev';

export type Org = {
  id: string; name: string; slug: string; status: string; site_name: string; logo_url: string | null; credit_label: string;
  min_stake: number; max_stake: number; managers_can_credit: boolean; manager_float_enabled: boolean;
};

export async function requestHost(): Promise<string> {
  const h = await headers();
  const raw = (process.env.TRUST_PROXY === 'true' ? h.get('x-forwarded-host') : null) ?? h.get('host') ?? '';
  return raw.split(',')[0].trim().toLowerCase().replace(/:\d+$/, '');
}

export const orgForHost = cache(async (host: string): Promise<Org | null> => {
  let domain = host;
  if (devMode() && (host === 'localhost' || host === '127.0.0.1')) domain = process.env.SITE_DEV_DOMAIN ?? 'demo.playpitch.local';
  const d = await one<{ org_id: string }>(`select org_id from core.org_domains where domain = $1`, [domain]);
  if (!d) return null;
  // org_settings is behind Row-Level Security, so read it as an anonymous visitor of that org.
  return cone<Org>({ orgId: d.org_id, role: 'anon', actorId: null },
    `select o.id, o.name, o.slug::text, o.status, s.site_name, s.logo_url, s.credit_label, s.min_stake, s.max_stake,
            s.managers_can_credit, s.manager_float_enabled
       from core.orgs o join core.org_settings s on s.org_id = o.id where o.id = $1`, [d.org_id]);
});

export async function currentOrg(): Promise<Org | null> {
  return orgForHost(await requestHost());
}
