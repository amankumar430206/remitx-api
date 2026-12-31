import { randomBytes } from 'crypto';
import { v4 as uuidv4 } from 'uuid';
import bcrypt from 'bcrypt';
import { AppError } from '../../shared/errors/AppError.js';
import redis from '../../config/redis.js';
import { revokeAccess, revokeSessions } from '../../shared/utils/sessions.js';
import db from '../../config/database.js';
import { PERMISSION_CATALOG, findUnknownPermissions } from '../../shared/utils/permissionCatalog.js';
import { writeAudit } from '../../shared/utils/audit.js';
import * as repo from './tenants.repository.js';

const DEFAULT_THEME = {
  primary_color: '#1a56db',
  secondary_color: '#7e3af2',
  logo_url: null,
  favicon_url: null,
  company_name: 'RemitX',
  custom_domain: null,
  font_family: 'Inter',
  webhook_url: null,
  webhook_secret: null,
  webhook_enabled: false,
};

// ─── Default role hierarchy ─────────────────────────────────────────────────────
// A clean, simple tier every tenant gets out of the box:
//   super_admin  → platform/system owner (seeded once, not per tenant)
//   client_admin → administers the client/tenant workspace
//   user         → regular client user
// Everything else (maker, checker, sub-client roles) is an optional TEMPLATE that
// a super admin or client admin can instantiate on demand from the UI.
const NAV_ALL  = ['fx_rates:view', 'kyc:view', 'assistant:view'];
const NAV_USER = ['fx_rates:view', 'kyc:view', 'assistant:view'];

export const CORE_ROLES = {
  client_admin: {
    name: 'Client Admin',
    description: 'Administers the client workspace — manages users, roles, beneficiaries, and payments.',
    permissions: ['payments:*', 'beneficiaries:*', 'accounts:*', 'users:*', 'subclients:*', 'reports:*', 'admin:config', ...NAV_ALL],
  },
  user: {
    name: 'User',
    description: 'Regular client user — creates payments and manages beneficiaries.',
    permissions: ['payments:create', 'payments:view', 'beneficiaries:view', 'beneficiaries:create', 'accounts:view', 'reports:view', ...NAV_USER],
  },
};

// Pre-defined starting points an admin can load when creating a new role. These
// are NOT seeded for new tenants — they are offered in the UI as templates.
export const ROLE_TEMPLATES = {
  maker: {
    name: 'Maker',
    description: 'Creates and cancels payments; cannot approve.',
    permissions: ['payments:create', 'payments:cancel', 'beneficiaries:create', 'accounts:view', 'reports:view', ...NAV_USER],
  },
  checker: {
    name: 'Checker',
    description: 'Approves payments and views reports; cannot create payments.',
    permissions: ['payments:approve', 'payments:view_all', 'accounts:view', 'reports:view', 'reports:export', ...NAV_USER],
  },
  subclient_admin: {
    name: 'Sub-client Admin',
    description: 'Administers a sub-client and its users.',
    permissions: ['payments:create', 'payments:approve', 'beneficiaries:*', 'accounts:create', 'accounts:view', 'users:invite', 'reports:view', ...NAV_USER],
  },
  subclient_user: {
    name: 'Sub-client User',
    description: 'Day-to-day sub-client operations.',
    permissions: ['payments:create', 'beneficiaries:create', 'accounts:view', ...NAV_USER],
  },
};

// Display order for the role list — higher in the hierarchy first, custom roles last.
const ROLE_RANK = {
  super_admin: 0, client_admin: 1, user: 2,
  maker: 3, checker: 4, subclient_admin: 5, subclient_user: 6,
};
const rankOf = (key) => (key in ROLE_RANK ? ROLE_RANK[key] : 50);

// Seed the core role hierarchy (metadata + permissions) for a tenant. Idempotent:
// existing role metadata is left untouched so tenant edits survive re-runs.
export const seedRoleDefaults = async (tenantId, trx) => {
  for (const [key, def] of Object.entries(CORE_ROLES)) {
    await repo.seedSystemRole(tenantId, { key, name: def.name, description: def.description }, trx);
    await repo.setRolePermissions(tenantId, key, def.permissions, trx);
  }
};

// Templates offered in the UI when creating a role (name + suggested permissions).
export const getRoleTemplates = async () =>
  Object.entries(ROLE_TEMPLATES).map(([key, def]) => ({
    key,
    name: def.name,
    description: def.description,
    permissions: def.permissions,
  }));

export const getTenantConfig = async (tenantId) => {
  const tenant = await repo.findTenantById(tenantId);
  if (!tenant) return null;
  const { id, slug, name, status } = tenant;
  return { id, slug, name, status };
};

// Convert DB snake_case row → camelCase API response shape
const formatTheme = (row) => ({
  primaryColor:   row.primary_color   ?? DEFAULT_THEME.primary_color,
  secondaryColor: row.secondary_color ?? DEFAULT_THEME.secondary_color,
  logoUrl:        row.logo_url        ?? null,
  logoWhiteOnDark: row.logo_white_on_dark ?? true,
  faviconUrl:     row.favicon_url     ?? null,
  tenantName:     row.company_name    ?? DEFAULT_THEME.company_name,
  fontFamily:     row.font_family     ?? DEFAULT_THEME.font_family,
  loginHeadline:  row.login_headline  ?? null,
  loginMessage:   row.login_message   ?? null,
  loginHighlights: row.login_highlights ?? null,
  supportEmail:   row.support_email   ?? null,
  termsUrl:       row.terms_url       ?? null,
  privacyUrl:     row.privacy_url     ?? null,
});

// A tenant "has custom theme" when their row exists AND at least one visual
// field is non-null (i.e. not wiped by a reset).
const rowHasCustomTheme = (row) =>
  !!row && (INHERITED_FIELDS.some((field) => row[field]) || row.logo_white_on_dark != null);

// Kept apart from INHERITED_FIELDS: false is a choice, which the || fallback would skip over
const inheritedFlag = (...rows) =>
  rows.map((row) => row?.logo_white_on_dark).find((value) => value != null) ?? null;

// Fields a workspace has not set fall back one by one: to its client's (for a
// workspace created through a client's signup link), then to the platform's.
const INHERITED_FIELDS = [
  'primary_color', 'secondary_color', 'logo_url', 'favicon_url', 'company_name', 'font_family',
  'login_headline', 'login_message', 'login_highlights', 'support_email', 'terms_url', 'privacy_url',
];

const PLATFORM_SLUG = 'default';

const codeOf = (client) =>
  (client && client.slug !== PLATFORM_SLUG ? client.brand_code ?? client.slug : null);

// The global branding: the platform's own settings, with the chosen client's laid over them.
// exceptId leaves that client out, to show what it would inherit.
const resolveGlobal = async (exceptId) => {
  const platform = await repo.findGlobalThemeConfig();
  const sourceId = platform?.global_source_tenant_id;
  const source = sourceId ? await repo.findTenantById(sourceId) : null;
  if (!source || source.id === exceptId) return { row: platform, platform, source };

  const config = await repo.findThemeConfig(source.id);
  const row = {};
  for (const field of INHERITED_FIELDS) row[field] = config?.[field] || platform?.[field] || null;
  row.company_name = config?.company_name || source.name;
  row.logo_white_on_dark = inheritedFlag(config, platform);
  return { row, platform, source };
};

// withoutOwn gives what the workspace would show if it set nothing itself
const buildTheme = async (tenant, { withoutOwn = false } = {}) => {
  const { row: globalConfig } = await resolveGlobal(tenant?.id);
  if (!tenant || tenant.slug === PLATFORM_SLUG) {
    const row = (withoutOwn ? null : globalConfig) ?? DEFAULT_THEME;
    return { row, config: globalConfig, brandCode: null };
  }

  const parent = tenant.parent_tenant_id ? await repo.findTenantById(tenant.parent_tenant_id) : null;
  const config = await repo.findThemeConfig(tenant.id);
  const own = withoutOwn ? null : config;
  const parentConfig = parent ? await repo.findThemeConfig(parent.id) : null;

  const row = {};
  for (const field of INHERITED_FIELDS) {
    row[field] = own?.[field] || parentConfig?.[field] || globalConfig?.[field] || null;
  }
  row.logo_white_on_dark = inheritedFlag(own, parentConfig, globalConfig);
  // A client is never shown under the platform's name
  row.company_name = own?.company_name || parentConfig?.company_name || (parent ?? tenant).name;

  return { row, config, brandCode: codeOf(parent ?? tenant) };
};

export const getTenantTheme = async (tenantId) => {
  const { row, config, brandCode } = await buildTheme(await repo.findTenantById(tenantId));

  // formatTheme picks public fields only, so webhook_secret never leaves here
  return {
    ...formatTheme(row),
    brandCode,
    hasCustomTheme: rowHasCustomTheme(config),
    hasOwnLogo: !!config?.logo_url,
  };
};

// Branding for signed-out pages: the link's code (or an invite's workspace), else the
// domain or IP the page was opened on, else the platform's.
export const getPublicBranding = async ({ code, tenant: slug, host }) => {
  let tenant = null;
  if (code) tenant = await repo.findClientByCode(code);
  else if (slug) tenant = await repo.findTenantBySlug(slug);
  if (!tenant && host) tenant = await repo.findClientByHost(host);
  const { row, brandCode } = await buildTheme(tenant);
  return { ...formatTheme(row), brandCode };
};

// For the super admin's editor: what is set here, and what applies where it is blank
export const getBrandingForEdit = async (tenantId) => {
  const tenant = await repo.findTenantById(tenantId);
  const theme = await getTenantTheme(tenantId);
  const { row: inherited } = await buildTheme(tenant, { withoutOwn: true });
  const config = await repo.findThemeConfig(tenantId);
  const own = formatTheme(Object.fromEntries(INHERITED_FIELDS.map((f) => [f, config?.[f] ?? null])));
  // formatTheme fills platform defaults, which are not this workspace's own values
  if (!config?.primary_color) own.primaryColor = null;
  if (!config?.secondary_color) own.secondaryColor = null;
  if (!config?.company_name) own.tenantName = null;
  if (!config?.font_family) own.fontFamily = null;
  own.logoWhiteOnDark = config?.logo_white_on_dark ?? null;
  const { source } = await resolveGlobal();
  const globalSource = source ? { id: source.id, name: source.name } : null;
  // The global editor shows the platform's own images, not the chosen client's
  const images = tenant?.slug === PLATFORM_SLUG
    ? { logoUrl: config?.logo_url ?? null, faviconUrl: config?.favicon_url ?? null }
    : {};
  return { ...theme, ...images, effective: theme, own, inherited: formatTheme(inherited), globalSource };
};

export const getPwaManifest = async ({ code, tenant: slug, host }) => {
  let tenant = null;
  if (code) tenant = await repo.findClientByCode(code);
  else if (slug) tenant = await repo.findTenantBySlug(slug);
  if (!tenant && host) tenant = await repo.findClientByHost(host);
  const { row, brandCode } = await buildTheme(tenant);
  const theme = formatTheme(row);

  const name = theme.tenantName || 'RemitX';
  const shortName = name.length > 12 ? name.slice(0, 12).trim() : name;
  const themeColor = theme.primaryColor || '#3b82f6';

  const icons = [];
  if (theme.logoUrl) {
    icons.push(
      { src: theme.logoUrl, sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: theme.logoUrl, sizes: '512x512', type: 'image/png', purpose: 'any' },
    );
  }
  if (theme.faviconUrl) {
    icons.push({ src: theme.faviconUrl, sizes: '64x64', type: 'image/png', purpose: 'any' });
  }
  if (!icons.length) {
    icons.push(
      { src: '/icon-192.svg', sizes: '192x192', type: 'image/svg+xml', purpose: 'any maskable' },
      { src: '/icon-512.svg', sizes: '512x512', type: 'image/svg+xml', purpose: 'any maskable' },
    );
  }

  return {
    name,
    short_name: shortName,
    description: `${name} — Cross-border payments`,
    theme_color: themeColor,
    background_color: '#0f172a',
    display: 'standalone',
    orientation: 'portrait-primary',
    scope: '/',
    start_url: brandCode ? `/login?code=${brandCode}` : '/dashboard',
    icons,
    shortcuts: [
      { name: 'Dashboard', url: '/dashboard', description: 'Go to dashboard' },
      { name: 'Send Payment', url: '/payments/new', description: 'Send a new payment' },
      { name: 'Payments', url: '/payments', description: 'View all payments' },
    ],
  };
};

export const findClientByCode = async (code) => repo.findClientByCode(code);

export const isCodeTaken = async (code, exceptId) => repo.isCodeTaken(code, exceptId);

export const isHostTaken = async (hosts, exceptId) => repo.isHostTaken(hosts, exceptId);

export const getBrandCode = (client) => codeOf(client);

// Returns the platform-wide default theme (the RemitX tenant's branding).
export const getGlobalTheme = async () => {
  const globalConfig = await repo.findGlobalThemeConfig();
  if (!globalConfig) return { ...formatTheme(DEFAULT_THEME), hasCustomTheme: false };
  const { webhook_secret, ...safe } = globalConfig;
  return { ...formatTheme(safe), hasCustomTheme: rowHasCustomTheme(globalConfig) };
};

// Makes a client's branding the global one, or with null goes back to the platform's own.
export const setGlobalSource = async (tenantId) => {
  const platformId = (await repo.findTenantBySlug(PLATFORM_SLUG)).id;
  if (tenantId) {
    const client = await repo.findTenantById(tenantId);
    if (!client) throw new AppError('NOT_FOUND', 'Tenant not found', 404);
    if (client.id === platformId || client.parent_tenant_id) {
      throw new AppError('VALIDATION_ERROR', 'Only a client\'s branding can be made global', 400);
    }
  }
  await repo.upsertThemeConfig(platformId, { global_source_tenant_id: tenantId });
};

// Reset a tenant's branding to global inheritance (nulls theme columns).
export const resetTenantTheme = async (tenantId) => {
  await repo.resetThemeFields(tenantId);
  // Return the theme they'll now see (the global fallback)
  return getTenantTheme(tenantId);
};

export const getWebhookConfig = async (tenantId) => {
  const config = await repo.findThemeConfig(tenantId);
  return {
    webhook_url: config?.webhook_url || null,
    webhook_enabled: config?.webhook_enabled || false,
    has_secret: !!(config?.webhook_secret),
  };
};

export const updateWebhookConfig = async (tenantId, { webhookUrl, webhookSecret, webhookEnabled }) => {
  if (webhookUrl !== undefined) {
    try { new URL(webhookUrl); } catch {
      throw new AppError('VALIDATION_ERROR', 'webhook_url must be a valid URL', 400);
    }
  }

  const data = {};
  if (webhookUrl !== undefined) data.webhook_url = webhookUrl;
  if (webhookEnabled !== undefined) data.webhook_enabled = webhookEnabled;
  if (webhookSecret !== undefined) {
    data.webhook_secret = webhookSecret || randomBytes(32).toString('hex');
  }

  const row = await repo.upsertWebhookConfig(tenantId, data);
  return {
    webhook_url: row.webhook_url,
    webhook_enabled: row.webhook_enabled,
    has_secret: !!(row.webhook_secret),
  };
};

// ─── Theme (client_admin update) ──────────────────────────────────────────────

const HEX_COLOR = /^#[0-9a-fA-F]{6}$/;
const ALLOWED_FONTS = ['Inter', 'DM Sans', 'Geist', 'System UI', 'Roboto', 'Lato', 'Open Sans', 'Poppins', 'Montserrat'];

// Hosted logo links must be https. Image data is only accepted through setLogo,
// which checks its type and size.
const isValidLogoUrl = (url) => {
  if (!url) return true;
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:';
  } catch {
    return false;
  }
};

const TEXT_FIELDS = {
  companyName:   ['company_name', 256],
  loginHeadline: ['login_headline', 80],
  loginMessage:  ['login_message', 240],
  supportEmail:  ['support_email', 254],
  termsUrl:      ['terms_url', 2000],
  privacyUrl:    ['privacy_url', 2000],
};
const EMAIL = /^[^\s@<>"?&]+@[^\s@<>"?&]+\.[^\s@<>"?&]+$/;

const invalid = (message) => new AppError('VALIDATION_ERROR', message, 400);
// Blank clears a field, so that it is inherited again
const orNull = (value) => (typeof value === 'string' ? value.trim() || null : value);

export const updateTheme = async (tenantId, payload) => {
  const data = {};
  const set = (column, value, check, message) => {
    if (value === undefined) return;
    const clean = orNull(value);
    if (clean !== null && !check(clean)) throw invalid(message);
    data[column] = clean;
  };

  set('primary_color', payload.primaryColor, (v) => HEX_COLOR.test(v), 'primaryColor must be a valid hex color (e.g. #1a56db)');
  set('secondary_color', payload.secondaryColor, (v) => HEX_COLOR.test(v), 'secondaryColor must be a valid hex color');
  set('font_family', payload.fontFamily, (v) => ALLOWED_FONTS.includes(v), `fontFamily must be one of: ${ALLOWED_FONTS.join(', ')}`);
  set('logo_url', payload.logoUrl, isValidLogoUrl, 'logoUrl must be a valid https URL');
  set('logo_white_on_dark', payload.logoWhiteOnDark, (v) => typeof v === 'boolean', 'logoWhiteOnDark must be true or false');
  for (const [key, [column, max]] of Object.entries(TEXT_FIELDS)) {
    set(column, payload[key], (v) => typeof v === 'string' && v.length <= max, `${key} must be at most ${max} characters`);
  }
  if (data.support_email && !EMAIL.test(data.support_email)) throw invalid('supportEmail must be an email address');
  for (const [key, column] of [['termsUrl', 'terms_url'], ['privacyUrl', 'privacy_url']]) {
    if (data[column] && !isValidLogoUrl(data[column])) throw invalid(`${key} must be a valid https URL`);
  }
  if (payload.loginHighlights !== undefined) {
    const lines = (payload.loginHighlights ?? []).map((line) => String(line).trim()).filter(Boolean);
    if (lines.length > 4 || lines.some((line) => line.length > 90)) {
      throw invalid('loginHighlights allows up to 4 lines of 90 characters');
    }
    data.login_highlights = lines.length ? lines : null;
  }

  if (Object.keys(data).length) await repo.upsertThemeConfig(tenantId, data);
  return getTenantTheme(tenantId);
};

// ─── Logo ─────────────────────────────────────────────────────────────────────

// Identified by leading bytes: the client's filename and Content-Type are not trusted.
// PNG and JPEG only, the formats the PDF reports can draw.
const LOGO_SIGNATURES = [
  { mime: 'image/png',  bytes: [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] },
  { mime: 'image/jpeg', bytes: [0xff, 0xd8, 0xff] },
];

// Stored as a data: URI, so it is served with the theme itself
const setImage = (column) => async (tenantId, file) => {
  if (!file) throw new AppError('VALIDATION_ERROR', 'An image file is required', 400);

  const type = LOGO_SIGNATURES.find(({ bytes }) => bytes.every((b, i) => file.buffer[i] === b));
  if (!type) throw new AppError('VALIDATION_ERROR', 'The image must be a PNG or JPEG', 400);

  await repo.upsertThemeConfig(tenantId, {
    [column]: `data:${type.mime};base64,${file.buffer.toString('base64')}`,
  });
  return getTenantTheme(tenantId);
};

const removeImage = (column) => async (tenantId) => {
  await repo.upsertThemeConfig(tenantId, { [column]: null });
  return getTenantTheme(tenantId);
};

export const setLogo = setImage('logo_url');
export const removeLogo = removeImage('logo_url');
export const setFavicon = setImage('favicon_url');
export const removeFavicon = removeImage('favicon_url');

// ─── User management ──────────────────────────────────────────────────────────

// Validate that a role exists for this tenant (covers both seeded defaults and
// tenant-authored custom roles — the roles table is the single source of truth).
const assertRoleAssignable = async (tenantId, role) => {
  const found = await repo.findRoleByKey(tenantId, role);
  if (!found) {
    throw new AppError('VALIDATION_ERROR', `Unknown role: ${role}`, 400);
  }
};

export const inviteUser = async (tenantId, { email, role, firstName, lastName }) => {
  await assertRoleAssignable(tenantId, role);

  // Placeholder password — user sets real password via invite/accept
  const passwordHash = await bcrypt.hash(uuidv4(), 10);
  const user = await repo.createUser({
    tenant_id: tenantId,
    email,
    role,
    first_name: firstName || null,
    last_name: lastName || null,
    password_hash: passwordHash,
    status: 'invited',
    kyc_status: 'pending',
  });

  // Store invite token in Redis (TTL 72h)
  const token = randomBytes(32).toString('hex');
  await redis.setex(`invite:${token}`, 72 * 3600, user.id);

  const { password_hash, mfa_secret, ...safe } = user;
  return { user: safe, inviteToken: token };
};

// The original token cannot be looked up by user, so sharing again issues a new one.
export const reissueInvite = async (userId, tenantId, actorId, req) => {
  const user = await repo.findUserById(userId, tenantId);
  if (!user) throw new AppError('NOT_FOUND', 'User not found', 404);
  if (user.status !== 'invited') {
    throw new AppError('CONFLICT', 'This user has already accepted their invite', 409);
  }

  const tenant = await db('tenants').where({ id: tenantId }).first();
  const inviteToken = randomBytes(32).toString('hex');
  await redis.setex(`invite:${inviteToken}`, 72 * 3600, user.id);

  writeAudit({ tenantId, actorId, action: 'user.invite_reissued', resourceType: 'user', resourceId: user.id, req });

  return { inviteToken, tenantSlug: tenant.slug, email: user.email };
};

export const listUsers = async (tenantId) => repo.listUsers(tenantId);

export const getUserById = async (id, tenantId) => {
  const user = await repo.findUserById(id, tenantId);
  if (!user) throw new AppError('NOT_FOUND', 'User not found', 404);
  return user;
};

export const updateUserStatus = async (id, tenantId, status) => {
  const VALID = ['active', 'inactive', 'suspended'];
  if (!VALID.includes(status)) {
    throw new AppError('VALIDATION_ERROR', `status must be one of: ${VALID.join(', ')}`, 400);
  }
  const user = await repo.updateUserStatus(id, tenantId, status);
  if (!user) throw new AppError('NOT_FOUND', 'User not found', 404);
  if (status !== 'active') await revokeSessions(user.id);
  return user;
};

export const updateUserPermissions = async (tenantId, userId, { role }) => {
  await assertRoleAssignable(tenantId, role);
  const user = await repo.updateUserRole(userId, tenantId, role);
  if (!user) throw new AppError('NOT_FOUND', 'User not found', 404);

  // Invalidate permission cache so next login re-fetches
  await redis.del(`perms:${userId}`);
  await revokeAccess(userId);
  return user;
};

// ─── Sub-clients ──────────────────────────────────────────────────────────────

export const createSubClient = async (tenantId, parentUserId, { email, role, firstName, lastName }) => {
  const SUB_ROLES = ['subclient_admin', 'subclient_user'];
  if (!SUB_ROLES.includes(role)) {
    throw new AppError('VALIDATION_ERROR', `role must be one of: ${SUB_ROLES.join(', ')}`, 400);
  }

  const passwordHash = await bcrypt.hash(uuidv4(), 10);
  let user;
  try {
    user = await db.transaction(async (trx) => {
      // Sub-client roles are optional templates, so a tenant may not have this one
      // yet. Without it the invited user would sign in with no permissions.
      if (!(await repo.findRoleByKey(tenantId, role, trx))) {
        const { name, description, permissions } = ROLE_TEMPLATES[role];
        await repo.createRoleMeta(tenantId, { key: role, name, description }, trx);
        await repo.setRolePermissions(tenantId, role, permissions, trx);
      }
      return repo.createUser({
        tenant_id: tenantId,
        parent_user_id: parentUserId,
        email,
        role,
        first_name: firstName || null,
        last_name: lastName || null,
        password_hash: passwordHash,
        status: 'invited',
        kyc_status: 'pending',
      }, trx);
    });
  } catch (err) {
    if (err.code === '23505' && err.constraint === 'users_tenant_id_email_unique') {
      throw new AppError('CONFLICT', 'A user with this email already exists', 409);
    }
    throw err;
  }

  const token = randomBytes(32).toString('hex');
  await redis.setex(`invite:${token}`, 72 * 3600, user.id);

  const { password_hash, mfa_secret, ...safe } = user;
  return { user: safe, inviteToken: token };
};

export const listSubClients = async (tenantId, requestingUserId, role) => {
  // client_admin sees all sub-clients; others see only their own subtree
  const parentFilter = role === 'client_admin' ? null : requestingUserId;
  return repo.listSubClients(tenantId, parentFilter);
};

export const getSubClientById = async (id, tenantId) => {
  const user = await repo.findSubClientById(id, tenantId);
  if (!user) throw new AppError('NOT_FOUND', 'Sub-client not found', 404);
  return user;
};

// ─── Roles ────────────────────────────────────────────────────────────────────

const ROLE_KEY_PATTERN = /^[a-z][a-z0-9_]{1,63}$/;

// Derive a stable, URL-safe key from a human role name. e.g. "Treasury Ops" -> "treasury_ops"
const slugifyRoleKey = (name) =>
  String(name)
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 64);

const assertPermissionsValid = (permissions) => {
  if (!Array.isArray(permissions)) {
    throw new AppError('VALIDATION_ERROR', 'permissions must be an array', 400);
  }
  const unknown = findUnknownPermissions(permissions);
  if (unknown.length > 0) {
    throw new AppError('VALIDATION_ERROR', `Unknown permission(s): ${unknown.join(', ')}`, 400);
  }
};

// Drop cached permissions for everyone holding this role so the next request re-derives them.
const invalidateRoleCache = async (tenantId, roleKey) => {
  const users = await repo.getUsersWithRole(tenantId, roleKey);
  await Promise.all(users.map((u) => redis.del(`perms:${u.id}`)));
};

export const getPermissionCatalog = async () => PERMISSION_CATALOG;

// Roles ordered by hierarchy (super_admin → client_admin → user → templates → custom).
// Includes a `userCount` field showing how many users currently hold each role.
export const listRoles = async (tenantId) => {
  const [roles, userCounts] = await Promise.all([
    repo.listRoles(tenantId),
    repo.countUsersPerRole(tenantId),
  ]);
  return roles
    .sort((a, b) => rankOf(a.key) - rankOf(b.key) || a.name.localeCompare(b.name))
    .map((r) => ({ ...r, userCount: userCounts[r.key] ?? 0 }));
};

export const createRole = async (tenantId, { name, key, description, permissions = [] }, actorId) => {
  if (!name || typeof name !== 'string' || !name.trim()) {
    throw new AppError('VALIDATION_ERROR', 'role name is required', 400);
  }
  const roleKey = key ? String(key).toLowerCase() : slugifyRoleKey(name);
  if (!ROLE_KEY_PATTERN.test(roleKey)) {
    throw new AppError('VALIDATION_ERROR', 'role key must start with a letter and contain only lowercase letters, numbers, and underscores', 400);
  }
  assertPermissionsValid(permissions);

  const existing = await repo.findRoleByKey(tenantId, roleKey);
  if (existing) {
    throw new AppError('CONFLICT', `A role with key "${roleKey}" already exists`, 409);
  }

  await db.transaction(async (trx) => {
    await repo.createRoleMeta(tenantId, { key: roleKey, name: name.trim(), description }, trx);
    await repo.setRolePermissions(tenantId, roleKey, permissions, trx);
  });

  await writeAudit({
    tenantId, actorId, action: 'role.created',
    resourceType: 'role', resourceId: roleKey,
    after: { key: roleKey, name: name.trim(), permissions },
  });

  return { role: roleKey, key: roleKey, name: name.trim(), description: description ?? null, isSystem: false, permissions, userCount: 0 };
};

export const updateRole = async (tenantId, key, { name, description, permissions }, actorId, actorPermissions = []) => {
  const role = await repo.findRoleByKey(tenantId, key);
  if (!role) throw new AppError('NOT_FOUND', 'Role not found', 404);

  const isSuperAdmin = actorPermissions.includes('*:*');
  if (role.is_system && !isSuperAdmin) {
    throw new AppError('FORBIDDEN', 'System roles cannot be modified. Create a custom role instead.', 403);
  }

  if (name !== undefined && (!name || !String(name).trim())) {
    throw new AppError('VALIDATION_ERROR', 'role name cannot be empty', 400);
  }
  if (permissions !== undefined) assertPermissionsValid(permissions);

  const before = { name: role.name, description: role.description };

  await db.transaction(async (trx) => {
    if (name !== undefined || description !== undefined) {
      await repo.updateRoleMeta(tenantId, key, {
        name: name !== undefined ? String(name).trim() : undefined,
        description,
      }, trx);
    }
    if (permissions !== undefined) {
      await repo.setRolePermissions(tenantId, key, permissions, trx);
    }
  });

  if (permissions !== undefined) await invalidateRoleCache(tenantId, key);

  const [updated] = (await repo.listRoles(tenantId)).filter((r) => r.key === key);

  await writeAudit({
    tenantId, actorId, action: 'role.updated',
    resourceType: 'role', resourceId: key,
    before,
    after: { name: updated?.name, permissions: updated?.permissions },
  });

  return updated;
};

export const deleteRole = async (tenantId, key, actorId) => {
  const role = await repo.findRoleByKey(tenantId, key);
  if (!role) throw new AppError('NOT_FOUND', 'Role not found', 404);

  if (role.is_system) {
    throw new AppError('FORBIDDEN', 'System roles cannot be deleted.', 403);
  }

  const userCount = await repo.countUsersWithRole(tenantId, key);
  if (userCount > 0) {
    throw new AppError('ROLE_IN_USE', `Cannot delete role "${key}" — ${userCount} user(s) still assigned. Reassign them first.`, 409);
  }

  await repo.deleteRole(tenantId, key);

  await writeAudit({
    tenantId, actorId, action: 'role.deleted',
    resourceType: 'role', resourceId: key,
    before: { key, name: role.name },
  });

  return { key, deleted: true };
};

// ─── Feature flags ────────────────────────────────────────────────────────────

export const getFeatureFlags = async (tenantId) => {
  const flags = await repo.getFeatureFlags(tenantId);
  return flags;
};

export const updateFeatureFlags = async (tenantId, flags) => {
  if (typeof flags !== 'object' || Array.isArray(flags)) {
    throw new AppError('VALIDATION_ERROR', 'flags must be a key-value object', 400);
  }
  const sanitized = Object.fromEntries(
    Object.entries(flags).map(([k, v]) => [String(k), Boolean(v)])
  );
  return repo.upsertFeatureFlags(tenantId, sanitized);
};
