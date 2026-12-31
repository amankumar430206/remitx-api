import request from 'supertest';
import app from '../../src/app.js';
import db from '../../src/config/database.js';
import redis from '../../src/config/redis.js';

const TENANT = { 'X-Tenant-Slug': 'remitx' };
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const API = '/api/v1/account-requests';

let admin;
let superAdmin;
let tenantId;
let adminId;

const login = async (email, password) => {
  const res = await request(app).post('/api/v1/auth/login').set(TENANT).send({ email, password });
  return res.body.data.accessToken;
};

const as = (token, method, url) =>
  request(app)[method](url).set(TENANT).set('Authorization', `Bearer ${token}`);

const fees = (rows) => db('fee_configs').insert(rows.map(([category, value]) => ({
  tenant_id: tenantId, fee_category: category, fee_type: 'flat', fee_value: value,
  source_currency: null, dest_currency: null, inherit_global: false, is_active: true,
})));

beforeAll(async () => {
  const rl = await redis.keys('rl:*');
  if (rl.length) await redis.del(...rl);

  admin = await login('cadmin@remitx.com', 'Test@1234!');
  superAdmin = await login('admin@remitx.com', 'Admin@RemitX2024!');
  ({ id: adminId, tenant_id: tenantId } = await db('users').where({ email: 'cadmin@remitx.com' }).first());

  // Start the requester with no accounts so the one-time fee applies
  await db('accounts').where({ tenant_id: tenantId, user_id: adminId }).update({ status: 'closed' });
  await db('account_requests').where({ tenant_id: tenantId }).delete();
  await db('collection_accounts').where({ tenant_id: tenantId }).delete();
  await db('fee_configs').where({ tenant_id: tenantId }).whereIn('fee_category', ['account_activation', 'iban_creation']).delete();
});

afterAll(async () => {
  await db('fee_configs').where({ tenant_id: tenantId }).whereIn('fee_category', ['account_activation', 'iban_creation']).delete();
  await db.destroy();
  await redis.quit();
});

describe('paid account requests', () => {
  let id;

  test('with no fee, the account is created directly', async () => {
    const res = await as(admin, 'post', '/api/v1/accounts').send({ currency: 'CHF' });
    expect(res.status).toBe(201);
    await db('accounts').where({ tenant_id: tenantId, id: res.body.data.id }).update({ status: 'closed' });
  });

  test('with a fee, direct creation is refused', async () => {
    await fees([['account_activation', 25], ['iban_creation', 10]]);
    const res = await as(admin, 'post', '/api/v1/accounts').send({ currency: 'GBP' });
    expect(res.status).toBe(402);
  });

  test('a request needs bank details for the currency', async () => {
    const res = await as(admin, 'post', API).send({ currency: 'GBP' });
    expect(res.body.error.code).toBe('COLLECTION_NOT_CONFIGURED');
  });

  test('only a reviewer can set bank details', async () => {
    const body = { currency: 'GBP', accountName: 'RemitX Ltd', bankName: 'Test Bank', accountNumber: '12345678' };
    expect((await as(admin, 'put', `${API}/collection-accounts`).send(body)).status).toBe(403);
    expect((await as(superAdmin, 'put', `${API}/collection-accounts?tenantId=${tenantId}`).send(body)).status).toBe(200);
  });

  test('a first request carries both fees and the bank details', async () => {
    const res = await as(admin, 'post', API).send({ currency: 'GBP' });
    expect(res.status).toBe(201);
    expect(res.body.data.total_fee).toBe('35.00000000');
    expect(res.body.data.bank_details.accountNumber).toBe('12345678');
    id = res.body.data.id;

    for (const viewer of [admin, superAdmin]) {
      const one = await as(viewer, 'get', `${API}/${id}`);
      expect(one.status).toBe(200);
      expect(one.body.data.user_email).toBe('cadmin@remitx.com');
    }
  });

  test('a second first-time request is refused', async () => {
    const res = await as(admin, 'post', API).send({ currency: 'USD' });
    expect(res.body.error.code).toBe('REQUEST_EXISTS');
  });

  test('cannot approve before a receipt is uploaded', async () => {
    expect((await as(superAdmin, 'post', `${API}/${id}/approve`)).status).toBe(422);
  });

  test('receipt type is judged by content', async () => {
    const res = await as(admin, 'post', `${API}/${id}/receipt`).attach('receipt', Buffer.from('<svg/>'), 'a.png');
    expect(res.status).toBe(400);
  });

  test('receipt upload moves to review, and the reviewer can open it', async () => {
    const res = await as(admin, 'post', `${API}/${id}/receipt`).attach('receipt', PNG, 'proof.png');
    expect(res.body.data.status).toBe('pending_review');
    const file = await as(superAdmin, 'get', `${API}/${id}/receipt`);
    expect(file.status).toBe(200);
    expect(file.headers['content-type']).toBe('image/png');
    const queue = await as(superAdmin, 'get', `${API}/review?status=pending_review`);
    expect(queue.body.data.map((r) => r.id)).toContain(id);
  });

  test('rejection keeps the reason, and the user can upload again', async () => {
    const res = await as(superAdmin, 'post', `${API}/${id}/reject`).send({ reason: 'Amount does not match' });
    expect(res.body.data.status).toBe('rejected');
    const again = await as(admin, 'post', `${API}/${id}/receipt`).attach('receipt', PNG, 'proof2.png');
    expect(again.body.data.status).toBe('pending_review');
    expect(again.body.data.review_note).toBeNull();
  });

  test('approval creates the account once', async () => {
    const [a, b] = await Promise.all([
      as(superAdmin, 'post', `${API}/${id}/approve`),
      as(superAdmin, 'post', `${API}/${id}/approve`),
    ]);
    expect([a.status, b.status].sort()).toEqual([200, 422]);
    const accounts = await db('accounts').where({ tenant_id: tenantId, user_id: adminId, currency: 'GBP', status: 'active' });
    expect(accounts).toHaveLength(1);
  });

  test('the next account carries only the IBAN fee', async () => {
    const res = await as(admin, 'get', `${API}/quote?currency=USD`);
    expect(res.body.data.totalFee).toBe('10.00000000');
    expect(res.body.data.collectionConfigured).toBe(false);
  });

  test('a reviewer cannot approve their own request', async () => {
    const me = await db('users').where({ email: 'admin@remitx.com' }).first();
    const [own] = await db('account_requests').insert({
      tenant_id: me.tenant_id, user_id: me.id, currency: 'NZD', reference: `AR-${Date.now()}`,
      activation_fee: 1, iban_fee: 0, total_fee: 1, bank_details: '{}', status: 'pending_review',
    }).returning('*');
    const res = await as(superAdmin, 'post', `${API}/${own.id}/approve`);
    expect(res.body.error.code).toBe('SELF_APPROVAL');
  });
});
