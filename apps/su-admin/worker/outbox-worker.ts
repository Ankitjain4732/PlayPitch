// Delivers queued credit pushes to sites. Run one or more: `npm run worker`.
import { pool } from '../lib/db';
import { runOnce } from '../lib/outbox';

const IDLE_MS = Number(process.env.WORKER_IDLE_MS ?? 2000);
let stopping = false;
for (const sig of ['SIGINT', 'SIGTERM'] as const) process.on(sig, () => { stopping = true; });

console.log('SU push worker started');
while (!stopping) {
  try {
    const results = await runOnce(20);
    if (results.length) console.log(new Date().toISOString(), results.join(' '));
    if (results.length < 20) await new Promise((r) => setTimeout(r, IDLE_MS));
  } catch (e) {
    console.error('worker error:', (e as Error).message);
    await new Promise((r) => setTimeout(r, 5000));
  }
}
await pool().end();
console.log('SU push worker stopped');
