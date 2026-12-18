// Signed HTTPS calls from the SU to a site's control API, with optional mutual TLS.
import { readFileSync } from 'node:fs';
import { Agent, fetch } from 'undici';
import { decrypt } from './secrets';
import { signedHeaders } from './signing';

export type SiteTarget = { api_base_url: string; key_id: string; hmac_secret: string };
export type SiteReply = { status: number; data: any };

let agent: Agent | undefined;
function dispatcher(): Agent {
  if (!agent) {
    const { SU_TLS_CERT, SU_TLS_KEY, SU_TLS_CA } = process.env;
    agent = new Agent({
      connect: {
        timeout: 10_000,
        ...(SU_TLS_CERT && SU_TLS_KEY ? { cert: readFileSync(SU_TLS_CERT), key: readFileSync(SU_TLS_KEY) } : {}),
        ...(SU_TLS_CA ? { ca: readFileSync(SU_TLS_CA) } : {}),
      },
      headersTimeout: 15_000,
      bodyTimeout: 15_000,
    });
  }
  return agent;
}

export async function callSite(site: SiteTarget, method: 'GET' | 'POST', path: string, idemKey: string,
                               payload?: unknown): Promise<SiteReply> {
  const body = payload === undefined ? '' : JSON.stringify(payload);
  const url = new URL(path, site.api_base_url.replace(/\/+$/, '') + '/');
  const res = await fetch(url, {
    method,
    headers: signedHeaders(site.key_id, decrypt(site.hmac_secret), method, url.pathname, idemKey, body),
    body: method === 'GET' ? undefined : body,
    dispatcher: dispatcher(),
    redirect: 'error',
  });
  const text = await res.text();
  let data: any = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = { raw: text.slice(0, 500) }; }
  return { status: res.status, data };
}
