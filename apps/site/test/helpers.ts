// A tiny browser stand-in: one cookie jar per person, the site chosen by X-Forwarded-Host (TRUST_PROXY=true).
export class Browser {
  cookies = new Map<string, string>();
  constructor(public base: string, public host: string | null = null) {}
  async call(method: string, path: string, data?: unknown, extra: Record<string, string> = {}) {
    const isForm = data instanceof FormData;
    const origin = this.host ? `http://${this.host}` : this.base;
    const res = await fetch(this.base + path, {
      method, redirect: 'manual',
      headers: {
        Origin: origin,
        ...(this.host ? { 'X-Forwarded-Host': this.host } : {}),
        ...(data !== undefined && !isForm ? { 'Content-Type': 'application/json' } : {}),
        Cookie: [...this.cookies].map(([k, v]) => `${k}=${v}`).join('; '),
        ...extra,
      },
      body: data === undefined ? undefined : isForm ? data : JSON.stringify(data),
    });
    for (const c of res.headers.getSetCookie()) {
      const [pair] = c.split(';');
      const i = pair.indexOf('=');
      const k = pair.slice(0, i), v = pair.slice(i + 1);
      if (!v || /max-age=0|expires=thu, 01 jan 1970/i.test(c)) this.cookies.delete(k); else this.cookies.set(k, v);
    }
    const ct = res.headers.get('content-type') ?? '';
    const body: any = ct.includes('json') ? await res.json() : ct.startsWith('image/') ? await res.arrayBuffer() : await res.text();
    return { status: res.status, body, headers: res.headers };
  }
}
