// Creates an SU user with a temporary password (printed once). For the very first login on a fresh install.
// Usage: npm run su:create-user -- someone@example.com "Their Name"
import { randomBytes } from 'node:crypto';
import { hashPassword } from '../lib/password';
import { pool } from '../lib/db';

const [email, name] = process.argv.slice(2);
if (!email || !name) { console.error('Usage: npm run su:create-user -- <email> "<name>"'); process.exit(1); }
const temp = `${randomBytes(9).toString('base64url')}7a`;
await pool().query(`insert into su.su_admins (email, name, password_hash, must_change_password) values (lower($1), $2, $3, true)`,
  [email, name, await hashPassword(temp)]);
await pool().query(`insert into su.su_audit_log (action, target_type, details) values ('su_user_created', 'admin', $1)`,
  [JSON.stringify({ email: email.toLowerCase(), by: 'cli' })]);
console.log(`Created ${email.toLowerCase()}. Temporary password (shown once): ${temp}`);
await pool().end();
