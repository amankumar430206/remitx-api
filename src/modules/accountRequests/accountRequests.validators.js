import Joi from 'joi';
import { SUPPORTED_CURRENCIES } from '../accounts/index.js';

const currency = Joi.string().length(3).uppercase().valid(...SUPPORTED_CURRENCIES).required();

export const createRequestSchema = Joi.object({
  currency,
  label: Joi.string().max(128).optional().allow('', null),
});

export const quoteQuerySchema = Joi.object({ currency });

export const reviewQuerySchema = Joi.object({
  status: Joi.string().valid('awaiting_payment', 'pending_review', 'rejected', 'provisioning', 'provision_failed', 'approved', 'cancelled'),
  page: Joi.number().integer().min(1).default(1),
  limit: Joi.number().integer().min(1).max(100).default(20),
});

export const rejectSchema = Joi.object({
  reason: Joi.string().trim().min(3).max(500).required(),
});

export const tenantQuerySchema = Joi.object({ tenantId: Joi.string().uuid() });

export const collectionAccountSchema = Joi.object({
  currency,
  accountName:   Joi.string().trim().max(128).required(),
  bankName:      Joi.string().trim().max(128).required(),
  accountNumber: Joi.string().trim().max(64).required(),
  routingCode:   Joi.string().trim().max(64).allow('', null),
  instructions:  Joi.string().trim().max(1000).allow('', null),
});
