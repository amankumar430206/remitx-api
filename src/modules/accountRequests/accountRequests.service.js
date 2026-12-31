import { randomBytes } from 'crypto';
import { existsSync } from 'fs';
import { mkdir, writeFile } from 'fs/promises';
import path from 'path';
import { notificationQueue } from '../../config/queues.js';
import { AppError } from '../../shared/errors/AppError.js';
import { writeAudit } from '../../shared/utils/audit.js';
import { add, isGreaterThan } from '../../shared/utils/money.js';
import { resolveFeeByCategory } from '../admin/index.js';
import { findActiveAccounts, provisionAccount } from '../accounts/index.js';
import * as repo from './accountRequests.repository.js';

const STALE_PROVISIONING_MS = 5 * 60 * 1000;

// The stored type comes from the file's first bytes, not from its name or declared type
const FILE_TYPES = [
  { mimetype: 'image/png',       ext: '.png', magic: Buffer.from([0x89, 0x50, 0x4e, 0x47]) },
  { mimetype: 'image/jpeg',      ext: '.jpg', magic: Buffer.from([0xff, 0xd8, 0xff]) },
  { mimetype: 'application/pdf', ext: '.pdf', magic: Buffer.from('%PDF-') },
];

const notify = (eventType, payload) => {
  notificationQueue.add(eventType, payload, { attempts: 3 }).catch(() => {});
};

const audit = (request, actorId, action, req) =>
  writeAudit({ tenantId: request.tenant_id, actorId, action, resourceType: 'account_request', resourceId: request.id, req });

const receiptPath = (tenantId, storedAs) => path.join(process.cwd(), 'uploads', tenantId, 'receipts', storedAs);

// Account opening is charged on a user's first account only; the IBAN fee on each one.
// Both are flat amounts in the currency of the account being opened.
const computeFees = async (userId, tenantId, currency, accounts) => {
  const [activation, iban] = await Promise.all([
    accounts.length ? null : resolveFeeByCategory(tenantId, 'account_activation', currency),
    resolveFeeByCategory(tenantId, 'iban_creation', currency),
  ]);
  const activationFee = activation?.feeAmount ?? '0.00000000';
  const ibanFee = iban.feeAmount;
  return { activationFee, ibanFee, totalFee: add(activationFee, ibanFee) };
};

const assertNoAccountIn = (accounts, currency) => {
  if (accounts.some((a) => a.currency === currency)) {
    throw new AppError('DUPLICATE_ACCOUNT', `A ${currency} account already exists`, 409);
  }
};

// Guard for the direct "create account" route, which must not bypass the fee
export const assertNoFeeDue = async (userId, tenantId, currency) => {
  const accounts = await findActiveAccounts(userId, tenantId);
  assertNoAccountIn(accounts, currency);
  const { totalFee } = await computeFees(userId, tenantId, currency, accounts);
  if (isGreaterThan(totalFee, '0')) {
    throw new AppError('PAYMENT_REQUIRED', 'This account has a fee. Request it and upload a payment receipt.', 402);
  }
};

export const getQuote = async (userId, tenantId, currency) => {
  const accounts = await findActiveAccounts(userId, tenantId);
  const fees = await computeFees(userId, tenantId, currency, accounts);
  const collection = await repo.findCollectionAccount(tenantId, currency);
  return {
    currency,
    ...fees,
    paymentRequired: isGreaterThan(fees.totalFee, '0'),
    collectionConfigured: !!collection,
  };
};

export const createRequest = async ({ userId, tenantId, currency, label }, req) => {
  const request = await repo.transaction(async (trx) => {
    await repo.lockUser(userId, trx);

    const accounts = await findActiveAccounts(userId, tenantId, trx);
    assertNoAccountIn(accounts, currency);

    const open = await repo.listOpenByUser(userId, tenantId, trx);
    if (open.some((r) => r.currency === currency)) {
      throw new AppError('REQUEST_EXISTS', `You already have an open ${currency} account request`, 409);
    }

    const fees = await computeFees(userId, tenantId, currency, accounts);
    if (!isGreaterThan(fees.totalFee, '0')) {
      throw new AppError('NO_FEE_DUE', 'This account has no fee; create it directly', 422);
    }
    // Before the first account exists, only one request can carry the one-time fee
    if (!accounts.length && open.length) {
      throw new AppError('REQUEST_EXISTS', 'Finish or cancel your open account request first', 409);
    }

    const collection = await repo.findCollectionAccount(tenantId, currency, trx);
    if (!collection) {
      throw new AppError('COLLECTION_NOT_CONFIGURED', `Payments in ${currency} are not set up yet. Contact support.`, 422);
    }

    return repo.insertRequest({
      tenant_id: tenantId,
      user_id: userId,
      currency,
      label: label || null,
      reference: `AR-${randomBytes(5).toString('hex').toUpperCase()}`,
      activation_fee: fees.activationFee,
      iban_fee: fees.ibanFee,
      total_fee: fees.totalFee,
      bank_details: JSON.stringify({
        accountName: collection.account_name,
        bankName: collection.bank_name,
        accountNumber: collection.account_number,
        routingCode: collection.routing_code,
        instructions: collection.instructions,
      }),
    }, trx);
  });

  audit(request, userId, 'account_request.created', req);
  return request;
};

export const listMine = (userId, tenantId) => repo.listByUser(userId, tenantId);

const getOwn = async (id, userId, tenantId) => {
  const request = await repo.findRequest(id, tenantId);
  if (!request || request.user_id !== userId) throw new AppError('NOT_FOUND', 'Request not found', 404);
  return request;
};

export const uploadReceipt = async ({ id, userId, tenantId, file }, req) => {
  if (!file) throw new AppError('VALIDATION_ERROR', 'No file uploaded', 400);
  const type = FILE_TYPES.find((t) => file.buffer.subarray(0, t.magic.length).equals(t.magic));
  if (!type) throw new AppError('VALIDATION_ERROR', 'Receipt must be a JPG, PNG or PDF file', 400);

  await getOwn(id, userId, tenantId);

  // A new name each time: earlier receipts stay on disk as a record of what was sent
  const storedAs = `${randomBytes(16).toString('hex')}${type.ext}`;
  await mkdir(path.dirname(receiptPath(tenantId, storedAs)), { recursive: true });
  await writeFile(receiptPath(tenantId, storedAs), file.buffer);

  const updated = await repo.transition(id, tenantId, ['awaiting_payment', 'rejected'], {
    status: 'pending_review',
    receipt_stored_as: storedAs,
    receipt_filename: path.basename(file.originalname).slice(-255),
    receipt_mimetype: type.mimetype,
    submitted_at: new Date(),
    reviewed_by: null,
    reviewed_at: null,
    review_note: null,
  });
  if (!updated) throw new AppError('INVALID_STATE', 'A receipt cannot be uploaded for this request now', 422);

  notify('account_request.submitted', { tenantId, userId, requestId: id, reference: updated.reference });
  audit(updated, userId, 'account_request.receipt_uploaded', req);
  return updated;
};

export const cancelRequest = async (id, userId, tenantId, req) => {
  await getOwn(id, userId, tenantId);
  const updated = await repo.transition(id, tenantId, ['awaiting_payment', 'rejected'], { status: 'cancelled' });
  if (!updated) throw new AppError('INVALID_STATE', 'This request can no longer be cancelled', 422);
  audit(updated, userId, 'account_request.cancelled', req);
  return updated;
};

// ─── Review ───────────────────────────────────────────────────────────────────

// Platform admins review every tenant; anyone else granted the permission, their own
const reviewScope = (user) => (user.role === 'super_admin' ? null : user.tenantId);

export const listForReview = async (user, { status, page, limit }) => {
  const { data, total } = await repo.listForReview({ tenantId: reviewScope(user), status, page, limit });
  return { data, meta: { page, limit, total, totalPages: Math.ceil(total / limit) } };
};

// The owner always sees their own request; reviewers also see the others in their scope
export const getDetail = async (id, user, canReview) => {
  const own = await repo.findRequestDetail(id, user.tenantId);
  if (own?.user_id === user.sub) return own;

  const request = canReview ? await repo.findRequestDetail(id, reviewScope(user)) : null;
  if (!request) throw new AppError('NOT_FOUND', 'Request not found', 404);
  return request;
};

export const getReceipt = async (id, user, canReview) => {
  const request = canReview
    ? await repo.findRequestForReview(id, reviewScope(user))
    : await getOwn(id, user.sub, user.tenantId);
  if (!request?.receipt_stored_as) throw new AppError('NOT_FOUND', 'Receipt not found', 404);

  const filePath = receiptPath(request.tenant_id, request.receipt_stored_as);
  if (!existsSync(filePath)) throw new AppError('NOT_FOUND', 'File not found on server', 404);
  return { filePath, mimetype: request.receipt_mimetype };
};

const getReviewable = async (id, user) => {
  const request = await repo.findRequestForReview(id, reviewScope(user));
  if (!request) throw new AppError('NOT_FOUND', 'Request not found', 404);
  if (request.user_id === user.sub) {
    throw new AppError('SELF_APPROVAL', 'You cannot review your own account request', 403);
  }
  return request;
};

export const approveRequest = async (id, user, req) => {
  const request = await getReviewable(id, user);
  const { tenant_id: tenantId, user_id: userId, currency, label } = request;

  const claimed = await repo.claimForProvisioning(
    id, tenantId,
    { reviewed_by: user.sub, reviewed_at: new Date(), review_note: null },
    new Date(Date.now() - STALE_PROVISIONING_MS),
  );
  if (!claimed) throw new AppError('INVALID_STATE', 'This request is not waiting for approval', 422);

  let account;
  try {
    // An earlier attempt may have created the account and stopped before recording it
    account = (await findActiveAccounts(userId, tenantId)).find((a) => a.currency === currency)
      ?? await provisionAccount({ currency, label, userId, tenantId });
  } catch (err) {
    await repo.transition(id, tenantId, ['provisioning'], { status: 'provision_failed', review_note: err.message });
    audit(request, user.sub, 'account_request.provision_failed', req);
    throw new AppError('PROVISIONING_FAILED', 'Payment approved, but the account could not be created. Try again.', 502);
  }

  const approved = await repo.transition(id, tenantId, ['provisioning'], { status: 'approved', account_id: account.id });
  notify('account_request.approved', { tenantId, userId, requestId: id, reference: request.reference, currency });
  audit(request, user.sub, 'account_request.approved', req);
  return approved;
};

export const rejectRequest = async (id, user, reason, req) => {
  const request = await getReviewable(id, user);
  const updated = await repo.transition(id, request.tenant_id, ['pending_review', 'provision_failed'], {
    status: 'rejected', reviewed_by: user.sub, reviewed_at: new Date(), review_note: reason,
  });
  if (!updated) throw new AppError('INVALID_STATE', 'This request is not waiting for review', 422);

  notify('account_request.rejected', { tenantId: request.tenant_id, userId: request.user_id, requestId: id, reference: request.reference, reason });
  audit(updated, user.sub, 'account_request.rejected', req);
  return updated;
};

// ─── Collection bank accounts ─────────────────────────────────────────────────

const resolveTenant = async (user, tenantId) => {
  const target = reviewScope(user) ?? tenantId ?? user.tenantId;
  if (!await repo.tenantExists(target)) throw new AppError('NOT_FOUND', 'Client not found', 404);
  return target;
};

export const listCollectionAccounts = async (user, tenantId) =>
  repo.listCollectionAccounts(await resolveTenant(user, tenantId));

export const saveCollectionAccount = async (user, tenantId, data, req) => {
  const target = await resolveTenant(user, tenantId);
  const row = await repo.upsertCollectionAccount({
    tenant_id: target,
    currency: data.currency,
    account_name: data.accountName,
    bank_name: data.bankName,
    account_number: data.accountNumber,
    routing_code: data.routingCode || null,
    instructions: data.instructions || null,
  });
  writeAudit({ tenantId: target, actorId: user.sub, action: 'collection_account.saved', resourceType: 'collection_account', resourceId: row.id, req });
  return row;
};

export const removeCollectionAccount = async (user, tenantId, id, req) => {
  const target = await resolveTenant(user, tenantId);
  if (!await repo.deleteCollectionAccount(id, target)) throw new AppError('NOT_FOUND', 'Bank account not found', 404);
  writeAudit({ tenantId: target, actorId: user.sub, action: 'collection_account.removed', resourceType: 'collection_account', resourceId: id, req });
};
