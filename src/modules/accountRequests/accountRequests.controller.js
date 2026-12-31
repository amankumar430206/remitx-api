import * as service from './accountRequests.service.js';
import * as v from './accountRequests.validators.js';

const validate = (schema, value) => schema.validateAsync(value, { abortEarly: false });
const send = (req, res, data, status = 200) => res.status(status).json({ success: true, data, requestId: req.id });

export const quote = async (req, res) => {
  const { currency } = await validate(v.quoteQuerySchema, req.query);
  send(req, res, await service.getQuote(req.user.sub, req.user.tenantId, currency));
};

export const create = async (req, res) => {
  const body = await validate(v.createRequestSchema, req.body);
  const data = await service.createRequest({ userId: req.user.sub, tenantId: req.user.tenantId, ...body }, req);
  send(req, res, data, 201);
};

export const listMine = async (req, res) =>
  send(req, res, await service.listMine(req.user.sub, req.user.tenantId));

export const uploadReceipt = async (req, res) => {
  const data = await service.uploadReceipt(
    { id: req.params.id, userId: req.user.sub, tenantId: req.user.tenantId, file: req.file }, req,
  );
  send(req, res, data);
};

export const cancel = async (req, res) =>
  send(req, res, await service.cancelRequest(req.params.id, req.user.sub, req.user.tenantId, req));

const canReview = ({ permissions = [] }) =>
  permissions.some((p) => ['*:*', 'account_requests:*', 'account_requests:review'].includes(p));

export const detail = async (req, res) =>
  send(req, res, await service.getDetail(req.params.id, req.user, canReview(req.user)));

export const receipt = async (req, res) => {
  const { filePath, mimetype } = await service.getReceipt(req.params.id, req.user, canReview(req.user));
  res.setHeader('Content-Type', mimetype);
  res.setHeader('Content-Disposition', 'inline');
  res.sendFile(filePath);
};

export const listForReview = async (req, res) => {
  const query = await validate(v.reviewQuerySchema, req.query);
  const { data, meta } = await service.listForReview(req.user, query);
  res.json({ success: true, data, meta, requestId: req.id });
};

export const approve = async (req, res) =>
  send(req, res, await service.approveRequest(req.params.id, req.user, req));

export const reject = async (req, res) => {
  const { reason } = await validate(v.rejectSchema, req.body);
  send(req, res, await service.rejectRequest(req.params.id, req.user, reason, req));
};

export const listCollectionAccounts = async (req, res) => {
  const { tenantId } = await validate(v.tenantQuerySchema, req.query);
  send(req, res, await service.listCollectionAccounts(req.user, tenantId));
};

export const saveCollectionAccount = async (req, res) => {
  const { tenantId } = await validate(v.tenantQuerySchema, req.query);
  const body = await validate(v.collectionAccountSchema, req.body);
  send(req, res, await service.saveCollectionAccount(req.user, tenantId, body, req));
};

export const removeCollectionAccount = async (req, res) => {
  const { tenantId } = await validate(v.tenantQuerySchema, req.query);
  await service.removeCollectionAccount(req.user, tenantId, req.params.id, req);
  send(req, res, null);
};
