import request from 'supertest';
import app from '../../src/app.js';
import db from '../../src/config/database.js';
import redis from '../../src/config/redis.js';

const HEADER = { 'X-Tenant-Slug': 'remitx' };
const stamp = Date.now();
const CODE = `flypass-${stamp}`;
const PASSWORD = 'Correct@Pass123';
const email = `person-${stamp}@example.com`;

let token;
let client;
let other;
let child;

const branding = async (query) =>
  (await request(app).get('/api/v1/tenants/branding').query(query)).body.data;
const update = (id, body) =>
  request(app).put(`/api/v1/admin/tenants/${id}`).set(HEADER).set('Authorization', `Bearer ${token}`).send(body);
const clearLimits = async () => {
  const keys = await redis.keys('rl:*');
  if (keys.length) await redis.del(...keys);
};
const signUp = (body) =>
  request(app).post('/api/v1/auth/register').send({
    companyName: 'Sam Traders', password: PASSWORD, firstName: 'Sam', lastName: 'Lee', email, ...body,
  });

beforeAll(async () => {
  await clearLimits();
  const res = await request(app).post('/api/v1/auth/login').set(HEADER)
    .send({ email: 'admin@remitx.com', password: 'Admin@RemitX2024!' });
  token = res.body.data.accessToken;
  [client] = await db('tenants').insert({ slug: `fly-${stamp}`, name: 'Flypass Global' }).returning('*');
  [other] = await db('tenants').insert({ slug: `other-${stamp}`, name: 'Other Co' }).returning('*');
  await db('tenant_theme_configs').insert({ tenant_id: client.id, primary_color: '#0f766e' });
});

beforeEach(clearLimits);

afterAll(async () => {
  const ids = [child?.id, client.id, other.id].filter(Boolean);
  for (const id of ids) {
    for (const table of ['refresh_tokens', 'role_permissions', 'roles', 'users', 'tenant_theme_configs']) {
      await db(table).where({ tenant_id: id }).delete().catch(() => {});
    }
    await db('tenants').where({ id }).delete().catch(() => {});
  }
  await db.destroy();
  await redis.quit();
});

test('a client is found by its workspace ID until it is given a code', async () => {
  expect((await branding({ code: client.slug })).brandCode).toBe(client.slug);

  expect((await update(client.id, { brandCode: CODE, allowLinkedSignup: false })).status).toBe(200);
  const theme = await branding({ code: CODE });
  expect(theme).toMatchObject({ brandCode: CODE, tenantName: 'Flypass Global', primaryColor: '#0f766e' });
  expect((await branding({ code: client.slug })).brandCode).toBeNull();
});

test('an unknown code gets the platform branding, without a code', async () => {
  const theme = await branding({ code: 'nobody-here' });
  expect(theme.brandCode).toBeNull();
  expect(theme).toEqual(await branding({}));
  expect(theme).not.toHaveProperty('webhookSecret');
});

test('a listed domain or IP gives the client branding when there is no code', async () => {
  const domain = `pay-${stamp}.example.com`;
  const ip = '203.0.113.7';
  expect((await update(client.id, { brandHosts: [domain, ip] })).status).toBe(200);

  expect((await branding({ host: domain })).brandCode).toBe(CODE);
  expect((await branding({ host: ip })).brandCode).toBe(CODE);
  expect((await branding({ host: 'elsewhere.example.com' })).brandCode).toBeNull();
  expect((await branding({ code: 'nobody-here', host: domain })).brandCode).toBe(CODE);
  expect((await update(other.id, { brandHosts: [ip] })).status).toBe(409);
  expect((await update(other.id, { brandHosts: ['https://x.example.com/login'] })).status).toBe(400);
});

test('blank fields follow the global branding, and set ones override it', async () => {
  const put = (body) => request(app).put(`/api/v1/admin/tenants/${client.id}/branding`)
    .set(HEADER).set('Authorization', `Bearer ${token}`).send(body);
  const get = async () => (await request(app).get(`/api/v1/admin/tenants/${client.id}/branding`)
    .set(HEADER).set('Authorization', `Bearer ${token}`)).body.data;

  expect((await put({
    loginHeadline: 'Pay the world', loginHighlights: ['Fast', ' ', 'Safe'],
    supportEmail: 'help@flypass.example.com', termsUrl: 'https://flypass.example.com/terms',
  })).status).toBe(200);
  expect(await branding({ code: CODE })).toMatchObject({
    loginHeadline: 'Pay the world', loginHighlights: ['Fast', 'Safe'], supportEmail: 'help@flypass.example.com',
  });
  expect((await get()).own).toMatchObject({ primaryColor: '#0f766e', secondaryColor: null, tenantName: null });

  await put({ loginHeadline: '', primaryColor: null });
  const after = await get();
  expect(after.own).toMatchObject({ loginHeadline: null, primaryColor: null });
  expect(after.primaryColor).toBe(after.inherited.primaryColor);
  expect(after.tenantName).toBe('Flypass Global');

  expect((await put({ termsUrl: 'javascript:alert(1)' })).status).toBe(400);
  expect((await put({ supportEmail: 'a@b.com?bcc=x@y.com' })).status).toBe(400);
  expect((await put({ loginHighlights: ['1', '2', '3', '4', '5'] })).status).toBe(400);
  await put({ primaryColor: '#0f766e' });
});

test('the white dark-mode logo is on by default and can be turned off', async () => {
  const put = (logoWhiteOnDark) => request(app).put(`/api/v1/admin/tenants/${client.id}/branding`)
    .set(HEADER).set('Authorization', `Bearer ${token}`).send({ logoWhiteOnDark });

  expect((await branding({ code: CODE })).logoWhiteOnDark).toBe(true);
  expect((await put(false)).status).toBe(200);
  expect((await branding({ code: CODE })).logoWhiteOnDark).toBe(false);
  const own = async () => (await request(app).get(`/api/v1/admin/tenants/${client.id}/branding`)
    .set(HEADER).set('Authorization', `Bearer ${token}`)).body.data.own.logoWhiteOnDark;
  expect(await own()).toBe(false);
  await put(null);
  expect(await own()).toBeNull();
  expect((await branding({ code: CODE })).logoWhiteOnDark).toBe(true);
});

test('a super admin can make a client\'s branding the global one, and undo it', async () => {
  const choose = (tenantId, auth = token) => request(app).put('/api/v1/admin/global-theme/source')
    .set(HEADER).set('Authorization', `Bearer ${auth}`).send({ tenantId });
  const before = await branding();

  const { body } = await request(app).post('/api/v1/auth/login').set(HEADER)
    .send({ email: 'cadmin@remitx.com', password: 'Test@1234!' });
  expect((await choose(client.id, body.data.accessToken)).status).toBe(403);

  expect((await choose(client.id)).status).toBe(200);
  expect(await branding()).toMatchObject({ primaryColor: '#0f766e', tenantName: 'Flypass Global', brandCode: null });

  expect((await choose(null)).status).toBe(200);
  expect(await branding()).toEqual(before);
});

test('a code cannot take another workspace ID', async () => {
  expect((await update(other.id, { brandCode: CODE })).status).toBe(409);
  expect((await update(other.id, { brandCode: client.slug })).status).toBe(409);
});

test('signing up creates a linked workspace that inherits the client branding', async () => {
  expect((await signUp({ slug: `sam-${stamp}`, code: CODE })).status).toBe(202);

  // The emailed token is only stored hashed, so plant a known one for the same signup
  const [key] = await redis.keys('signup:*');
  const pending = await redis.get(key);
  await redis.del(key);
  const { sha256 } = await import('../../src/shared/utils/crypto.js');
  const verify = 'a'.repeat(64);
  await redis.setex(`signup:${sha256(verify)}`, 60, pending);

  const res = await request(app).post('/api/v1/auth/register/verify').send({ token: verify });
  expect(res.status).toBe(201);
  child = res.body.data.tenant;
  expect(child.parent_tenant_id).toBe(client.id);

  const theme = (await request(app).get('/api/v1/tenants/theme').set({ 'X-Tenant-Slug': child.slug })).body.data;
  expect(theme).toMatchObject({ brandCode: CODE, tenantName: 'Flypass Global', primaryColor: '#0f766e' });
  expect((await branding({ tenant: child.slug })).brandCode).toBe(CODE);
  expect((await branding({ code: child.slug })).brandCode).toBeNull();
});

test('a linked workspace cannot have its own code or signup', async () => {
  expect((await update(child.id, { allowLinkedSignup: true })).status).toBe(400);
});

test('on the client link only the client workspaces are listed', async () => {
  const hash = (await db('users').where({ tenant_id: child.id, email }).first()).password_hash;
  await db('users').insert({
    tenant_id: other.id, email, password_hash: hash, role: 'client_admin', status: 'active', kyc_status: 'pending',
  });
  const login = (body) => request(app).post('/api/v1/auth/login').send({ email, password: PASSWORD, ...body });

  expect((await login({})).body.error.code).toBe('WORKSPACE_REQUIRED');
  const res = await login({ code: CODE });
  expect(res.status).toBe(200);
  expect(res.body.data.tenantSlug).toBe(child.slug);
  expect(res.body.data.user).not.toHaveProperty('tenant_parent_id');
});
