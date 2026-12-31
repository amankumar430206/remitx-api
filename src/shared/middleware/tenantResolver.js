import db from '../../config/database.js';
import { AppError } from '../errors/AppError.js';

// Signed-out routes that find the workspace themselves (from the email or signed token),
// or that create one (register).
// Sending X-Tenant-Slug still limits them to that workspace.
const TENANT_OPTIONAL = new Set(['/auth/login', '/auth/mfa/challenge', '/auth/password/reset-request', '/auth/register', '/auth/signup-status', '/auth/register/verify']);

export const tenantResolver = async (req, res, next) => {
  // Public branding names its client in the query, so no workspace applies
  if (req.path === '/tenants/branding') return next();

  if (!req.headers['x-tenant-slug'] && TENANT_OPTIONAL.has(req.path.replace(/\/+$/, ''))) {
    return next();
  }

  const host = req.hostname || '';
  let slug = req.headers['x-tenant-slug'] || host.split('.')[0];

  if (!slug || slug === 'localhost' || slug.startsWith('127') || slug === 'remitx-api') {
    slug = 'remitx';
  }

  const tenant = await db('tenants').where({ slug }).first();

  if (!tenant) {
    throw new AppError('TENANT_NOT_FOUND', 'Workspace not found', 404);
  }
  if (tenant.status !== 'active') {
    throw new AppError('TENANT_INACTIVE', 'Tenant is not active', 403);
  }

  req.tenantId = tenant.id;
  req.tenant = tenant;
  next();
};
