import request from 'supertest';
import { v4 as uuidv4 } from 'uuid';
import app from '../../src/app.js';
import db from '../../src/config/database.js';
import redis from '../../src/config/redis.js';

const TENANT_HEADER = { 'X-Tenant-Slug': 'remitx' };
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(32)]);

let token;
let paymentId;

const as = (method, url) => request(app)[method](url).set(TENANT_HEADER).set('Authorization', `Bearer ${token}`);

beforeAll(async () => {
  const keys = await redis.keys('rl:*');
  if (keys.length) await redis.del(...keys);

  const res = await request(app).post('/api/v1/auth/login').set(TENANT_HEADER)
    .send({ email: 'admin@remitx.com', password: 'Admin@RemitX2024!' });
  token = res.body.data.accessToken;
  const { user } = res.body.data;

  // Inserted directly: submitting a payment is covered elsewhere
  const beneficiary = await db('beneficiaries').where({ tenant_id: user.tenant_id }).first()
    ?? (await db('beneficiaries').insert({
      tenant_id: user.tenant_id, user_id: user.id, name: 'Receipt Test', country_code: 'GB', currency: 'GBP',
    }).returning('*'))[0];
  const account = await db('accounts').where({ tenant_id: user.tenant_id }).first()
    ?? (await as('post', '/api/v1/accounts').send({ currency: 'USD' })).body.data;

  const [{ id }] = await db('payments').insert({
    tenant_id: user.tenant_id, user_id: user.id, idempotency_key: uuidv4(),
    status: 'pending_approval', beneficiary_id: beneficiary.id, account_id: account.id, purpose_code: 'TRADE', quote_id: uuidv4(), reference: `RCPT-${Date.now()}`, source_amount: 10, source_currency: 'USD',
    dest_amount: 8, dest_currency: 'GBP', exchange_rate: 0.8, fee_amount: 0,
  }).returning('id');
  paymentId = id;
});

afterAll(async () => {
  await db.destroy();
  redis.disconnect();
});

describe('payment receipt', () => {
  test('is judged by content, not by name', async () => {
    const res = await as('post', `/api/v1/payments/${paymentId}/receipt`).attach('receipt', Buffer.from('<svg/>'), 'a.png');
    expect(res.status).toBe(400);
  });

  test('is stored once and can be opened', async () => {
    const res = await as('post', `/api/v1/payments/${paymentId}/receipt`).attach('receipt', PNG, 'proof.png');
    expect(res.status).toBe(200);
    expect(res.body.data.receipt_filename).toBe('proof.png');

    const file = await as('get', `/api/v1/payments/${paymentId}/receipt`);
    expect(file.status).toBe(200);
    expect(file.headers['content-type']).toBe('image/png');

    const again = await as('post', `/api/v1/payments/${paymentId}/receipt`).attach('receipt', PNG, 'other.png');
    expect(again.status).toBe(409);
  });

  test('cannot be attached to an unknown payment', async () => {
    const res = await as('post', `/api/v1/payments/${uuidv4()}/receipt`).attach('receipt', PNG, 'proof.png');
    expect(res.status).toBe(404);
  });
});
