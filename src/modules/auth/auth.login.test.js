import { jest } from '@jest/globals';
import bcrypt from 'bcrypt';

const repo = {
  findAccountsByEmail: jest.fn(),
  findTenantById: jest.fn(),
  findUserById: jest.fn(),
  getRolePermissions: jest.fn().mockResolvedValue([]),
  storeRefreshToken: jest.fn(),
  updateUserLastLogin: jest.fn(),
};
const redis = { get: jest.fn().mockResolvedValue(null), setex: jest.fn(), del: jest.fn() };
const tenantFirst = jest.fn();
const db = () => ({ where: () => ({ first: tenantFirst }) });

jest.unstable_mockModule('../../config/database.js', () => ({ default: db }));
jest.unstable_mockModule('../../config/redis.js', () => ({ default: redis }));
jest.unstable_mockModule('../tenants/index.js', () => ({
  seedRoleDefaults: jest.fn(), findClientByCode: jest.fn(), getBrandCode: jest.fn(),
}));
jest.unstable_mockModule('./auth.repository.js', () => repo);

const { login, mfaChallenge, passwordResetRequest, register } = await import('./auth.service.js');
const { config } = await import('../../config/index.js');
const { tenantResolver } = await import('../../shared/middleware/tenantResolver.js');

const PASSWORD = 'Correct@Pass123';
const email = 'person@example.com';
const hash = await bcrypt.hash(PASSWORD, 4);
const otherHash = await bcrypt.hash('Different@Pass123', 4);

const account = (n, over = {}) => ({
  id: `user-${n}`, tenant_id: `tenant-${n}`, email, role: 'maker', status: 'active',
  password_hash: hash, mfa_secret: null, mfa_enabled: false,
  tenant_slug: `workspace-${n}`, tenant_name: `Workspace ${n}`, tenant_status: 'active', ...over,
});

beforeEach(() => jest.clearAllMocks());

describe('login by email', () => {
  test('one account signs in to its own workspace', async () => {
    repo.findAccountsByEmail.mockResolvedValue([account(1)]);
    const res = await login({ email, password: PASSWORD });
    expect(res.tenantSlug).toBe('workspace-1');
    expect(res.user.tenant_id).toBe('tenant-1');
    for (const key of ['password_hash', 'mfa_secret', 'tenant_slug', 'tenant_status', 'tenant_name']) {
      expect(res.user).not.toHaveProperty(key);
    }
    expect(repo.storeRefreshToken).toHaveBeenCalledWith(expect.objectContaining({ tenantId: 'tenant-1' }));
  });

  test('same email, different passwords: the password picks the workspace', async () => {
    repo.findAccountsByEmail.mockResolvedValue([account(1, { password_hash: otherHash }), account(2)]);
    expect((await login({ email, password: PASSWORD })).tenantSlug).toBe('workspace-2');
  });

  test('same email and password in two workspaces asks which one, without issuing tokens', async () => {
    repo.findAccountsByEmail.mockResolvedValue([account(1), account(2)]);
    await expect(login({ email, password: PASSWORD })).rejects.toMatchObject({
      code: 'WORKSPACE_REQUIRED', statusCode: 409,
      details: [{ slug: 'workspace-1', name: 'Workspace 1' }, { slug: 'workspace-2', name: 'Workspace 2' }],
    });
    expect(repo.storeRefreshToken).not.toHaveBeenCalled();
  });

  test('a wrong password never reveals the workspaces', async () => {
    repo.findAccountsByEmail.mockResolvedValue([account(1), account(2)]);
    const err = await login({ email, password: 'nope' }).catch((e) => e);
    expect(err).toMatchObject({ code: 'INVALID_CREDENTIALS', statusCode: 401, details: [] });
  });

  test('suspended workspaces and inactive accounts are not offered', async () => {
    repo.findAccountsByEmail.mockResolvedValue([
      account(1, { tenant_status: 'suspended' }), account(2, { status: 'suspended' }), account(3),
    ]);
    expect((await login({ email, password: PASSWORD })).tenantSlug).toBe('workspace-3');

    repo.findAccountsByEmail.mockResolvedValue([account(1, { tenant_status: 'suspended' })]);
    await expect(login({ email, password: PASSWORD })).rejects.toMatchObject({ code: 'TENANT_INACTIVE' });

    repo.findAccountsByEmail.mockResolvedValue([account(2, { status: 'suspended' })]);
    await expect(login({ email, password: PASSWORD })).rejects.toMatchObject({ code: 'UNAUTHORIZED' });
  });

  test('MFA challenge continues in the workspace the password was checked against', async () => {
    const user = account(1, { mfa_enabled: true, mfa_secret: 'JBSWY3DPEHPK3PXP' });
    repo.findAccountsByEmail.mockResolvedValue([user]);
    const { tempToken, mfaRequired } = await login({ email, password: PASSWORD });
    expect(mfaRequired).toBe(true);

    const { default: speakeasy } = await import('speakeasy');
    const code = speakeasy.totp({ secret: user.mfa_secret, encoding: 'base32' });
    repo.findUserById.mockResolvedValue(user);
    repo.findTenantById.mockResolvedValue({ slug: 'workspace-1', status: 'active' });
    expect((await mfaChallenge({ tempToken, code })).tenantSlug).toBe('workspace-1');
    expect(repo.findUserById).toHaveBeenCalledWith('user-1', 'tenant-1');

    repo.findTenantById.mockResolvedValue({ slug: 'workspace-1', status: 'suspended' });
    await expect(mfaChallenge({ tempToken, code })).rejects.toMatchObject({ code: 'TENANT_INACTIVE' });
  });

  test('password reset creates one token per account', async () => {
    repo.findAccountsByEmail.mockResolvedValue([account(1), account(2)]);
    await passwordResetRequest(email);
    expect(redis.setex.mock.calls.map((c) => c[2])).toEqual(['user-1', 'user-2']);
  });
});

describe('signup', () => {
  test('can be switched off', async () => {
    config.publicSignupEnabled = false;
    await expect(register({ slug: 'acme' })).rejects.toMatchObject({ code: 'SIGNUP_DISABLED', statusCode: 403 });
    config.publicSignupEnabled = true;
  });

  test('reserved workspace IDs are refused', async () => {
    for (const slug of ['admin', 'api', 'www', 'remitx']) {
      await expect(register({ slug })).rejects.toMatchObject({ code: 'CONFLICT' });
    }
  });
});

describe('tenantResolver', () => {
  const run = async (path, headers = {}) => {
    const req = { path, headers, hostname: 'app.example.com' };
    await tenantResolver(req, {}, () => {});
    return req.tenantId;
  };

  test('login needs no workspace header, but honours one', async () => {
    expect(await run('/auth/login')).toBeUndefined();
    expect(tenantFirst).not.toHaveBeenCalled();
    tenantFirst.mockResolvedValue({ id: 'tenant-1', status: 'active' });
    expect(await run('/auth/login', { 'x-tenant-slug': 'workspace-1' })).toBe('tenant-1');
  });

  test('signup needs no workspace, whatever host the API is served from', async () => {
    expect(await run('/auth/register')).toBeUndefined();
    expect(tenantFirst).not.toHaveBeenCalled();
  });

  test('every other route still requires a workspace', async () => {
    tenantFirst.mockResolvedValue(undefined);
    await expect(run('/payments')).rejects.toMatchObject({ code: 'TENANT_NOT_FOUND' });
  });
});
