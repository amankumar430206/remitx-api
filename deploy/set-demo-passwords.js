// Replaces the published seed passwords with DEMO_PASSWORD.
// Accounts whose password was already changed are left alone.
import bcrypt from 'bcrypt';
import db from '../src/config/database.js';

const SEED_PASSWORDS = ['Admin@RemitX2024!', 'Test@1234!'];
const next = process.env.DEMO_PASSWORD ?? '';

if (next.length < 12 || SEED_PASSWORDS.includes(next)) {
  console.error('Set DEMO_PASSWORD to a new password of at least 12 characters.');
  process.exit(1);
}

const hash = await bcrypt.hash(next, 12);
const users = await db('users').whereNotNull('password_hash').select('id', 'tenant_id', 'password_hash');
let changed = 0;

for (const user of users) {
  const matches = await Promise.all(SEED_PASSWORDS.map((p) => bcrypt.compare(p, user.password_hash)));
  if (matches.some(Boolean)) {
    await db('users').where({ id: user.id, tenant_id: user.tenant_id }).update({ password_hash: hash });
    changed += 1;
  }
}

console.log(`Changed the password on ${changed} seeded account(s).`);
await db.destroy();
