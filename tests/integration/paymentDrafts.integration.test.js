import request from 'supertest';
import { v4 as uuidv4 } from 'uuid';
import app from '../../src/app.js';
import db from '../../src/config/database.js';
import redis from '../../src/config/redis.js';
import { creditAccount } from '../../src/modules/accounts/index.js';
import { saveDraft } from '../../src/modules/payments/payments.service.js';

// Cleans up only the rows it creates

const TENANT_HEADER = { 'X-Tenant-Slug': 'remitx' };

let token;
let tenantId;
let userId;
let accountId;
let beneficiaryId;
const draftIds = [];

const api = (method, path) =>
  request(app)[method](`/api/v1${path}`).set(TENANT_HEADER).set('Authorization', `Bearer ${token}`);

const newDraftId = () => {
  const id = uuidv4();
  draftIds.push(id);
  return id;
};

const draft = (overrides = {}, step = 2) => ({
  step,
  data: { beneficiaryId, beneficiaryName: 'Draft Recipient', sourceCurrency: 'USD', destinationCurrency: 'GBP', ...overrides },
});

beforeAll(async () => {
  const keys = await redis.keys('rl:*');
  if (keys.length) await redis.del(...keys);

  const login = await request(app)
    .post('/api/v1/auth/login')
    .set(TENANT_HEADER)
    .send({ email: 'admin@remitx.com', password: 'Admin@RemitX2024!' });
  token = login.body.data.accessToken;
  tenantId = login.body.data.user.tenant_id;

  userId = login.body.data.user.id;

  accountId = uuidv4();
  await db('accounts').insert({
    id: accountId, tenant_id: tenantId, user_id: userId,
    currency: 'USD', account_number: `DRAFT-${accountId.slice(0, 8)}`, status: 'active',
  });
  await db.transaction(async (trx) => {
    await creditAccount({ accountId, amount: '1000', tenantId, description: 'Draft test funding' }, trx);
  });

  const bene = await api('post', '/beneficiaries').send({
    entityType: 'INDIVIDUAL', firstName: 'Draft', lastName: 'Recipient',
    name: 'Draft Recipient', countryCode: 'GB', currency: 'GBP',
    sortCode: '200415', accountNumber: '87654321', purposeCode: 'TRADE',
  });
  if (bene.status >= 300) throw new Error(`beneficiary setup failed: ${JSON.stringify(bene.body.error)}`);
  beneficiaryId = bene.body.data.id;
});

afterAll(async () => {
  await db('payment_drafts').whereIn('id', draftIds).delete();
  await db('scheduled_payments').where({ tenant_id: tenantId, account_id: accountId }).delete();
  await db.destroy();
  await redis.quit();
});

describe('/api/v1/payments/drafts', () => {
  test('requires a signed-in user', async () => {
    const res = await request(app).get('/api/v1/payments/drafts').set(TENANT_HEADER);
    expect(res.status).toBe(401);
  });

  test('creates a draft, then updates the same one', async () => {
    const id = newDraftId();

    const created = await api('put', `/payments/drafts/${id}`).send(draft({ sourceAmount: '10' }));
    expect(created.status).toBe(200);
    expect(created.body.data).toMatchObject({ id, step: 2, data: { sourceAmount: '10' } });

    const updated = await api('put', `/payments/drafts/${id}`).send(draft({ sourceAmount: '25', note: 'Invoice 7' }, 3));
    expect(updated.body.data).toMatchObject({ id, step: 3, data: { sourceAmount: '25', note: 'Invoice 7' } });

    const list = await api('get', '/payments/drafts');
    expect(list.body.data.filter((d) => d.id === id)).toHaveLength(1);

    const one = await api('get', `/payments/drafts/${id}`);
    expect(one.body.data.data.sourceAmount).toBe('25');
  });

  test('rejects a draft without a recipient or with unknown fields', async () => {
    const id = newDraftId();
    const noRecipient = await api('put', `/payments/drafts/${id}`).send({ step: 1, data: {} });
    expect(noRecipient.status).toBe(400);

    const extra = await api('put', `/payments/drafts/${id}`).send(draft({ status: 'completed' }));
    expect(extra.status).toBe(400);
  });

  test("cannot read, overwrite or delete another user's draft", async () => {
    const id = newDraftId();
    await api('put', `/payments/drafts/${id}`).send(draft({ note: 'mine' }));

    // Hand the draft to a second user; the signed-in one must no longer reach it
    const owner = (await db('payment_drafts').where({ id }).first()).user_id;
    const admin = await db('users').where({ id: owner }).first();
    const otherId = uuidv4();
    await db('users').insert({ ...admin, id: otherId, email: `draft-other-${otherId}@example.test` });
    await db('payment_drafts').where({ id }).update({ user_id: otherId });

    expect((await api('get', `/payments/drafts/${id}`)).status).toBe(404);
    expect((await api('put', `/payments/drafts/${id}`).send(draft({ note: 'taken' }))).status).toBe(404);
    expect((await api('delete', `/payments/drafts/${id}`)).status).toBe(404);
    expect((await db('payment_drafts').where({ id }).first()).data.note).toBe('mine');

    await db('payment_drafts').where({ id }).update({ user_id: owner });
    await db('users').where({ id: otherId }).delete();
  });

  test('deletes a draft', async () => {
    const id = newDraftId();
    await api('put', `/payments/drafts/${id}`).send(draft());

    expect((await api('delete', `/payments/drafts/${id}`)).status).toBe(200);
    expect((await api('get', `/payments/drafts/${id}`)).status).toBe(404);
  });

  test('sending with the draft id removes the draft and blocks late saves', async () => {
    const id = newDraftId();
    await api('put', `/payments/drafts/${id}`).send(draft({ sourceAmount: '20' }, 4));

    const quote = (await api('post', '/fx/quote').send({ from: 'USD', to: 'GBP', fromAmount: '20' })).body.data;
    const sent = await api('post', '/payments')
      .set('Idempotency-Key', id)
      .send({ beneficiaryId, accountId, quoteId: quote.quoteId, purposeCode: 'TRADE' });
    expect(sent.status).toBe(201);

    expect((await api('get', `/payments/drafts/${id}`)).status).toBe(404);
    expect((await api('put', `/payments/drafts/${id}`).send(draft())).status).toBe(409);
  });

  test('keeps a half-filled scheduled payment and creates only one schedule from it', async () => {
    const id = newDraftId();
    const saved = await api('put', `/payments/drafts/${id}`)
      .send({ kind: 'scheduled', step: 1, data: { sourceAmount: '5', frequency: 'weekly' } });
    expect(saved.status).toBe(200);
    expect(saved.body.data).toMatchObject({ kind: 'scheduled', data: { sourceAmount: '5' } });

    // A draft stays the kind it was started as
    expect((await api('put', `/payments/drafts/${id}`).send(draft())).status).toBe(404);

    const body = {
      beneficiaryId, accountId, sourceCurrency: 'USD', destCurrency: 'GBP', sourceAmount: 5,
      purposeCode: 'TRADE', frequency: 'once', endDate: null, draftId: id,
      scheduledFor: new Date(Date.now() + 86_400_000).toISOString(),
    };
    expect((await api('post', '/scheduled-payments').send(body)).status).toBe(201);
    expect((await api('post', '/scheduled-payments').send(body)).status).toBe(409);

    expect(await db('scheduled_payments').where({ tenant_id: tenantId, account_id: accountId })).toHaveLength(1);
    expect((await api('get', `/payments/drafts/${id}`)).status).toBe(404);
    expect((await api('put', `/payments/drafts/${id}`)
      .send({ kind: 'scheduled', step: 1, data: { sourceAmount: '6' } })).status).toBe(409);
    expect((await api('get', '/payments/drafts')).body.data.map((d) => d.id)).not.toContain(id);
  });

  test('keeps a pay-on-behalf draft and sends it only once', async () => {
    const id = newDraftId();
    const data = { targetTenantId: tenantId, targetUserId: userId, userName: 'Target', sourceAmount: '15' };

    const missingPayee = await api('put', `/payments/drafts/${id}`)
      .send({ kind: 'on_behalf', step: 2, data: { sourceAmount: '15' } });
    expect(missingPayee.status).toBe(400);
    await expect(saveDraft(id, { kind: 'on_behalf', step: 2, data }, tenantId, { sub: userId, permissions: ['payments:create'] }))
      .rejects.toMatchObject({ code: 'FORBIDDEN' });

    expect((await api('put', `/payments/drafts/${id}`).send({ kind: 'on_behalf', step: 2, data })).status).toBe(200);

    // The amount step of the form lists the client's accounts with their balances
    const accounts = await api('get', `/admin/tenants/${tenantId}/accounts`);
    expect(accounts.status).toBe(200);
    expect(accounts.body.data.find((a) => a.id === accountId).balance).toBeDefined();

    const body = {
      targetUserId: userId, beneficiaryId, accountId, from: 'USD', to: 'GBP',
      amount: 15, purposeCode: 'TRADE', draftId: id,
    };
    expect((await api('post', '/admin/payments/on-behalf').send(body)).status).toBe(201);
    expect((await api('post', '/admin/payments/on-behalf').send(body)).status).toBe(409);

    expect(await db('payments').where({ tenant_id: tenantId, idempotency_key: id })).toHaveLength(1);
    expect((await api('get', `/payments/drafts/${id}`)).status).toBe(404);
    expect((await api('put', `/payments/drafts/${id}`).send({ kind: 'on_behalf', step: 2, data })).status).toBe(409);
  });
});
