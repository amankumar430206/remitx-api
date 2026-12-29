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

// A draft is a half-filled form, so only what identifies it is required
const DRAFT_FIELDS = {
  beneficiaryId: UUID,
  beneficiaryName: Joi.string().max(255).allow(''),
  accountId: UUID,
  sourceAmount: Joi.string().max(32).allow(''),
  sourceCurrency: Joi.string().length(3),
  destinationCurrency: Joi.string().length(3),
  purposeCode: Joi.string().valid(...PURPOSE_CODES).allow(''),
  note: Joi.string().max(1024).allow(''),
};

const sendDraftData = Joi.object({
  ...DRAFT_FIELDS,
  beneficiaryId: UUID.required(),
  beneficiaryCountry: Joi.string().max(3).allow(''),
  quoteType: Joi.string().max(32),
  lockPeriod: Joi.string().max(32),
  conversionSchedule: Joi.string().max(32),
});

const onBehalfDraftData = Joi.object({
  ...DRAFT_FIELDS,
  targetTenantId: UUID.required(),
  targetUserId: UUID.required(),
  tenantName: Joi.string().max(255).allow(''),
  userName: Joi.string().max(255).allow(''),
});

const scheduledDraftData = Joi.object({
  ...DRAFT_FIELDS,
  frequency: Joi.string().valid('once', 'weekly', 'monthly'),
  // Kept exactly as typed into the date inputs; validated for real when the schedule is created
  scheduledFor: Joi.string().max(32).allow(''),
  endDate: Joi.string().max(32).allow(''),
});

export const saveDraftSchema = Joi.object({
  kind: Joi.string().valid('send', 'on_behalf', 'scheduled').default('send'),
  step: Joi.number().integer().min(1).max(4).required(),
  data: Joi.when('kind', {
    switch: [
      { is: 'on_behalf', then: onBehalfDraftData },
      { is: 'scheduled', then: scheduledDraftData },
    ],
    otherwise: sendDraftData,
  }).required(),
});
