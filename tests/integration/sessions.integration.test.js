import request from 'supertest';
import app from '../../src/app.js';
import db from '../../src/config/database.js';
import redis from '../../src/config/redis.js';

const HEADER = { 'X-Tenant-Slug': 'remitx' };
const EMAIL = 'maker1@remitx.com';
const PASSWORD = 'Test@1234!';
const NEXT = 'Changed@5678!';
let original;

const signIn = async (email = EMAIL, password = PASSWORD) => {
  await redis.del(...(await redis.keys('rl:*')), 'rl:none');
  return (await request(app).post('/api/v1/auth/login').set(HEADER).send({ email, password })).body.data;
};
const me = (token) => request(app).get('/api/v1/auth/me').set(HEADER).set('Authorization', `Bearer ${token}`);
const refresh = (refreshToken) => request(app).post('/api/v1/auth/refresh').set(HEADER).send({ refreshToken });

beforeAll(async () => { original = await db('users').where({ email: EMAIL }).first(); });

afterAll(async () => {
  await db('users').where({ id: original.id }).update({ password_hash: original.password_hash, status: 'active' });
  await db('user_password_history').where({ user_id: original.id }).delete();
  await redis.del(`revoked:${original.id}`);
  await db.destroy();
});

test('a refresh token works once', async () => {
  const session = await signIn();
  const both = await Promise.all([refresh(session.refreshToken), refresh(session.refreshToken)]);
  expect(both.map((r) => r.status).sort()).toEqual([200, 401]);
});

test('ending one session leaves the others signed in', async () => {
  const [idle, other] = [await signIn(), await signIn()];
  const res = await request(app).post('/api/v1/auth/session/end').send({ refreshToken: idle.refreshToken });
  expect(res.status).toBe(200);
  expect((await refresh(idle.refreshToken)).status).toBe(401);
  expect((await refresh(other.refreshToken)).status).toBe(200);
});

test('changing the password ends every other session and keeps this one', async () => {
  const [mine, other] = [await signIn(), await signIn()];
  const res = await request(app).post('/api/v1/auth/password/change').set(HEADER)
    .set('Authorization', `Bearer ${mine.accessToken}`).send({ currentPassword: PASSWORD, newPassword: NEXT });
  expect(res.status).toBe(200);
  expect((await me(other.accessToken)).status).toBe(401);
  expect((await refresh(other.refreshToken)).status).toBe(401);
  expect((await me(res.body.data.accessToken)).status).toBe(200);
  expect((await refresh(res.body.data.refreshToken)).status).toBe(200);
});

test('suspending a user signs them out at once', async () => {
  const session = await signIn(EMAIL, NEXT);
  const admin = await signIn('cadmin@remitx.com');
  const res = await request(app).put(`/api/v1/tenants/users/${original.id}/status`).set(HEADER)
    .set('Authorization', `Bearer ${admin.accessToken}`).send({ status: 'suspended' });
  expect(res.status).toBe(200);
  expect((await me(session.accessToken)).status).toBe(401);
  expect((await refresh(session.refreshToken)).status).toBe(401);
});

test('a token in the address is accepted by the notification stream only', async () => {
  const admin = await signIn('cadmin@remitx.com');
  expect((await request(app).get(`/api/v1/auth/me?token=${admin.accessToken}`).set(HEADER)).status).toBe(401);
});
