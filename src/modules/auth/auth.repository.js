import db from '../../config/database.js';

// Signed-out lookup: the one place users are read without a tenant filter, because the email is
// what tells us the tenant. An email can exist in several workspaces, so this returns every account.
export const findAccountsByEmail = async (email, tenantId, trx = db) => {
  const query = trx('users as u')
    .join('tenants as t', 't.id', 'u.tenant_id')
    .where('u.email', email)
    .select('u.*', 't.slug as tenant_slug', 't.name as tenant_name', 't.status as tenant_status', 't.parent_tenant_id as tenant_parent_id');
  return tenantId ? query.where('u.tenant_id', tenantId) : query;
};

export const findTenantById = async (id, trx = db) =>
  trx('tenants').where({ id }).first();

export const findUserById = async (id, tenantId, trx = db) =>
  trx('users').where({ id, tenant_id: tenantId }).first();

export const updateUserLastLogin = async (id, tenantId, trx = db) =>
  trx('users').where({ id, tenant_id: tenantId }).update({ last_login_at: new Date(), updated_at: new Date() });

export const updateUser = async (id, tenantId, data, trx = db) =>
  trx('users').where({ id, tenant_id: tenantId }).update({ ...data, updated_at: new Date() });

export const storeRefreshToken = async ({ userId, tenantId, tokenHash, expiresAt }, trx = db) =>
  trx('refresh_tokens').insert({
    user_id: userId,
    tenant_id: tenantId,
    token_hash: tokenHash,
    expires_at: expiresAt,
    created_at: new Date(),
  });

export const findRefreshToken = async (tokenHash, trx = db) =>
  trx('refresh_tokens')
    .where({ token_hash: tokenHash })
    .whereNull('revoked_at')
    .where('expires_at', '>', new Date())
    .first();

export const deleteRefreshToken = async (tokenHash, trx = db) =>
  trx('refresh_tokens').where({ token_hash: tokenHash }).delete();

export const deleteUserRefreshTokens = async (userId, trx = db) =>
  trx('refresh_tokens').where({ user_id: userId }).delete();

export const getRolePermissions = async (tenantId, role, trx = db) =>
  trx('role_permissions').where({ tenant_id: tenantId, role }).select('permission');

export const getPasswordHistory = async (userId, limit = 5, trx = db) =>
  trx('user_password_history')
    .where({ user_id: userId })
    .orderBy('created_at', 'desc')
    .limit(limit)
    .select('password_hash');

export const addPasswordHistory = async (userId, passwordHash, trx = db) =>
  trx('user_password_history').insert({
    user_id: userId,
    password_hash: passwordHash,
    created_at: new Date(),
  });
