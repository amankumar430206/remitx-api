import Joi from 'joi';

const UUID = Joi.string().uuid({ version: 'uuidv4' });

const PURPOSE_CODES = ['TRADE', 'SUPPLIER', 'SALARY', 'SERVICES', 'CONTRACTOR', 'OTHER'];

export const submitPaymentSchema = Joi.object({
  beneficiaryId: UUID.required(),
  accountId: UUID.required(),
  quoteId: UUID.required(),
  purposeCode: Joi.string().valid(...PURPOSE_CODES).required(),
  note: Joi.string().max(1024).optional().allow('', null),
});

export const rejectPaymentSchema = Joi.object({
  reason: Joi.string().min(1).max(1024).required(),
});

// A draft is a half-filled form, so everything except the recipient is optional
export const saveDraftSchema = Joi.object({
  step: Joi.number().integer().min(1).max(4).required(),
  data: Joi.object({
    beneficiaryId: UUID.required(),
    beneficiaryName: Joi.string().max(255).allow(''),
    beneficiaryCountry: Joi.string().max(3).allow(''),
    accountId: UUID,
    sourceAmount: Joi.string().max(32).allow(''),
    sourceCurrency: Joi.string().length(3),
    destinationCurrency: Joi.string().length(3),
    purposeCode: Joi.string().valid(...PURPOSE_CODES).allow(''),
    note: Joi.string().max(1024).allow(''),
    quoteType: Joi.string().max(32),
    lockPeriod: Joi.string().max(32),
    conversionSchedule: Joi.string().max(32),
  }).required(),
});
