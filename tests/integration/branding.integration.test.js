import request from 'supertest';
import app from '../../src/app.js';
import db from '../../src/config/database.js';
import redis from '../../src/config/redis.js';

const TENANT_HEADER = { 'X-Tenant-Slug': 'remitx' };
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');

let token;
let client;

const upload = (url, buffer, filename = 'logo.png') =>
  request(app).post(url).set(TENANT_HEADER).set('Authorization', `Bearer ${token}`)
    .attach('logo', buffer, filename);

const themeOf = async (slug) =>
  (await request(app).get('/api/v1/tenants/theme').set({ 'X-Tenant-Slug': slug })).body.data;

beforeAll(async () => {
  const rlKeys = await redis.keys('rl:*');
  if (rlKeys.length) await redis.del(...rlKeys);

  const res = await request(app).post('/api/v1/auth/login').set(TENANT_HEADER)
    .send({ email: 'admin@remitx.com', password: 'Admin@RemitX2024!' });
  token = res.body.data.accessToken;

  [client] = await db('tenants').insert({ slug: `logo-test-${Date.now()}`, name: 'Logo Test' }).returning('*');
});

afterAll(async () => {
  await db('tenant_theme_configs').where({ tenant_id: client.id }).delete();
  await db('tenants').where({ id: client.id }).delete();
  await db.destroy();
  await redis.quit();
});

describe('client logo', () => {
  const url = () => `/api/v1/admin/tenants/${client.id}/branding/logo`;

  test('upload stores it for that tenant only and keeps inherited colours', async () => {
    const before = await themeOf(client.slug);
    const platformBefore = await themeOf('remitx');

    const res = await upload(url(), PNG);

    expect(res.status).toBe(200);
    expect(res.body.data.logoUrl).toBe(`data:image/png;base64,${PNG.toString('base64')}`);
    expect(res.body.data.hasOwnLogo).toBe(true);
    expect(res.body.data.primaryColor).toBe(before.primaryColor);
    expect((await themeOf(client.slug)).logoUrl).toBe(res.body.data.logoUrl);
    expect((await themeOf('remitx')).logoUrl).toBe(platformBefore.logoUrl);
  });

  test('remove falls back to the platform logo', async () => {
    const res = await request(app).delete(url()).set(TENANT_HEADER).set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(200);
    expect(res.body.data.hasOwnLogo).toBe(false);
    expect(res.body.data.logoUrl).toBe((await themeOf('remitx')).logoUrl);
  });

  test('type is judged by content, not by file name', async () => {
    const res = await upload(url(), Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'), 'logo.png');
    expect(res.status).toBe(400);
  });

  test('over 512 KB → 400', async () => {
    const res = await upload(url(), Buffer.concat([PNG, Buffer.alloc(512 * 1024)]));
    expect(res.status).toBe(400);
  });

  test('no file → 400', async () => {
    const res = await request(app).post(url()).set(TENANT_HEADER).set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(400);
  });

  test('without a token → 401', async () => {
    const res = await request(app).post('/api/v1/tenants/theme/logo').set(TENANT_HEADER).attach('logo', PNG, 'logo.png');
    expect(res.status).toBe(401);
  });

  test('image data cannot be set through the unchecked URL field', async () => {
    const res = await request(app).put('/api/v1/tenants/theme').set(TENANT_HEADER)
      .set('Authorization', `Bearer ${token}`).send({ logoUrl: 'data:text/html,hi' });
    expect(res.status).toBe(400);
  });
});
