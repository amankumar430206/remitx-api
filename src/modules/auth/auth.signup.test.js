import { jest } from '@jest/globals';

const store = new Map();
const redis = {
  get: jest.fn(async (k) => store.get(k) ?? null),
  setex: jest.fn(async (k, ttl, v) => store.set(k, v)),
  del: jest.fn(async (k) => store.delete(k)),
};

const inserted = [];
let takenSlug = false;
const table = (name) => ({
  where: () => ({ first: async () => (takenSlug ? { id: 'other' } : undefined) }),
  insert: (row) => {
    inserted.push([name, row]);
    return { returning: async () => [{ id: `${name}-1`, ...row }] };
  },
});
const db = Object.assign(jest.fn(table), { transaction: async (fn) => fn(table) });
const sendMail = jest.fn();

jest.unstable_mockModule('../../config/database.js', () => ({ default: db }));
jest.unstable_mockModule('../../config/redis.js', () => ({ default: redis }));
jest.unstable_mockModule('../tenants/index.js', () => ({
  seedRoleDefaults: jest.fn(),
  findClientByCode: jest.fn(),
  getBrandCode: jest.fn(),
}));
jest.unstable_mockModule('../../shared/utils/mailer.js', () => ({ sendMail }));
jest.unstable_mockModule('./auth.repository.js', () => ({
  getRolePermissions: jest.fn().mockResolvedValue([]),
  storeRefreshToken: jest.fn(),
}));

const { register, verifyRegistration, getSignupStatus } = await import('./auth.service.js');
const { config } = await import('../../config/index.js');

const form = {
  slug: 'acme', companyName: 'Acme', email: 'person@example.com',
  password: 'Correct@Pass123', firstName: 'Sam', lastName: 'Lee',
};
const sentToken = () => sendMail.mock.calls[0][0].text.match(/verify=([0-9a-f]+)/)[1];
const original = { ...config };

beforeEach(() => {
  jest.clearAllMocks();
  store.clear();
  inserted.length = 0;
  takenSlug = false;
  Object.assign(config, original);
});

test('signing up only sends an email: nothing is created yet', async () => {
  await expect(register(form)).resolves.toEqual({ email: form.email, expiresInHours: 24 });
  expect(inserted).toEqual([]);
  expect(sendMail).toHaveBeenCalledWith(expect.objectContaining({ to: form.email }));
  expect([...store.values()][0]).not.toContain(form.password);
});

test('the emailed link creates the workspace once', async () => {
  await register(form);
  const token = sentToken();
  const res = await verifyRegistration(token);
  expect(res.tenant.slug).toBe('acme');
  expect(res.user).toMatchObject({ email: form.email, role: 'client_admin' });
  expect(res.user).not.toHaveProperty('password_hash');
  await expect(verifyRegistration(token)).rejects.toMatchObject({ code: 'SIGNUP_LINK_EXPIRED' });
});

test('a workspace ID taken in the meantime is refused', async () => {
  await register(form);
  takenSlug = true;
  await expect(verifyRegistration(sentToken())).rejects.toMatchObject({ code: 'CONFLICT' });
  expect(inserted).toEqual([]);
});

test('production reports a failed email and keeps no pending signup', async () => {
  Object.assign(config, { nodeEnv: 'production', smtpHost: 'smtp.example.com', appUrl: 'https://app.example.com' });
  sendMail.mockRejectedValueOnce(new Error('refused'));
  await expect(register(form)).rejects.toMatchObject({ code: 'EMAIL_SEND_FAILED', statusCode: 503 });
  expect(store.size).toBe(0);
});

test('production without email or web address keeps signup closed', () => {
  Object.assign(config, { nodeEnv: 'production', smtpHost: '', appUrl: 'https://app.example.com' });
  expect(getSignupStatus().enabled).toBe(false);
  Object.assign(config, { smtpHost: 'smtp.example.com', appUrl: '' });
  expect(getSignupStatus().enabled).toBe(false);
});
