import db from '../../config/database.js';

const OPEN = ['awaiting_payment', 'pending_review', 'rejected', 'provisioning', 'provision_failed'];

export const transaction = (work) => db.transaction(work);

// Serialises request creation per user, so the one-time fee cannot be skipped by a race
export const lockUser = (userId, trx) =>
  trx.raw('SELECT pg_advisory_xact_lock(hashtext(?))', [userId]);

export const insertRequest = async (data, trx = db) => {
  const [row] = await trx('account_requests').insert(data).returning('*');
  return row;
};

export const findRequest = (id, tenantId, trx = db) =>
  trx('account_requests').where({ id, tenant_id: tenantId }).first();

// Reviewers with platform scope pass tenantId = null
export const findRequestForReview = (id, tenantId, trx = db) => {
  const q = trx('account_requests').where({ id });
  if (tenantId) q.where({ tenant_id: tenantId });
  return q.first();
};

export const findRequestDetail = (id, tenantId) => {
  const q = db('account_requests as r')
    .join('users as u', 'u.id', 'r.user_id')
    .join('tenants as t', 't.id', 'r.tenant_id')
    .where('r.id', id)
    .select('r.*', 'u.email as user_email', 't.name as tenant_name')
    .first();
  if (tenantId) q.where('r.tenant_id', tenantId);
  return q;
};

export const listOpenByUser = (userId, tenantId, trx = db) =>
  trx('account_requests').where({ user_id: userId, tenant_id: tenantId }).whereIn('status', OPEN);

export const listByUser = (userId, tenantId) =>
  db('account_requests')
    .where({ user_id: userId, tenant_id: tenantId })
    .whereNot({ status: 'cancelled' })
    .orderBy('created_at', 'desc');

export const listForReview = async ({ tenantId, status, page, limit }) => {
  const query = db('account_requests as r');
  if (tenantId) query.where('r.tenant_id', tenantId);
  if (status) query.where('r.status', status);

  const [{ count }] = await query.clone().count('* as count');
  const data = await query
    .join('users as u', 'u.id', 'r.user_id')
    .join('tenants as t', 't.id', 'r.tenant_id')
    .select('r.*', 'u.email as user_email', 't.name as tenant_name')
    .orderByRaw('COALESCE(r.submitted_at, r.created_at) ASC')
    .limit(limit)
    .offset((page - 1) * limit);

  return { data, total: parseInt(count, 10) };
};

// Moves a request on only if it is still in one of `from`; returns undefined otherwise
export const transition = async (id, tenantId, from, patch) => {
  const [row] = await db('account_requests')
    .where({ id, tenant_id: tenantId })
    .whereIn('status', from)
    .update({ ...patch, updated_at: new Date() })
    .returning('*');
  return row;
};

// Also reclaims a request left in "provisioning" by a process that stopped part way
export const claimForProvisioning = async (id, tenantId, patch, staleBefore) => {
  const [row] = await db('account_requests')
    .where({ id, tenant_id: tenantId })
    .where((q) => q
      .whereIn('status', ['pending_review', 'provision_failed'])
      .orWhere((s) => s.where('status', 'provisioning').where('updated_at', '<', staleBefore)))
    .update({ ...patch, status: 'provisioning', updated_at: new Date() })
    .returning('*');
  return row;
};

export const listCollectionAccounts = (tenantId) =>
  db('collection_accounts').where({ tenant_id: tenantId }).orderBy('currency');

export const findCollectionAccount = (tenantId, currency, trx = db) =>
  trx('collection_accounts').where({ tenant_id: tenantId, currency }).first();

export const upsertCollectionAccount = async (data) => {
  const [row] = await db('collection_accounts')
    .insert(data)
    .onConflict(['tenant_id', 'currency'])
    .merge({ ...data, updated_at: new Date() })
    .returning('*');
  return row;
};

export const deleteCollectionAccount = (id, tenantId) =>
  db('collection_accounts').where({ id, tenant_id: tenantId }).delete();

export const tenantExists = (tenantId) => db('tenants').where({ id: tenantId }).first('id');
