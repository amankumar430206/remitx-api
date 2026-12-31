import * as service from './auth.service.js';
import * as validators from './auth.validators.js';

export const login = async (req, res) => {
  const { error, value } = validators.loginSchema.validate(req.body);
  if (error) throw error;

  const result = await service.login({ ...value, tenantId: req.tenantId });
  res.json({ success: true, data: result, requestId: req.id });
};

export const refresh = async (req, res) => {
  const { error, value } = validators.refreshSchema.validate(req.body);
  if (error) throw error;

  const result = await service.refresh(value.refreshToken);
  res.json({ success: true, data: result, requestId: req.id });
};

export const logout = async (req, res) => {
  await service.logout({
    jti: req.user.jti,
    exp: req.user.exp,
    userId: req.user.sub,
  });
  res.json({ success: true, data: null, requestId: req.id });
};

export const setupMfa = async (req, res) => {
  const result = await service.setupMfa(req.user.sub, req.tenantId);
  res.json({ success: true, data: result, requestId: req.id });
};

export const verifyMfa = async (req, res) => {
  const { error, value } = validators.mfaVerifySchema.validate(req.body);
  if (error) throw error;

  const result = await service.verifyMfa(req.user.sub, req.tenantId, value.code);
  res.json({ success: true, data: result, requestId: req.id });
};

export const mfaChallenge = async (req, res) => {
  const { error, value } = validators.mfaChallengeSchema.validate(req.body);
  if (error) throw error;

  const result = await service.mfaChallenge(value);
  res.json({ success: true, data: result, requestId: req.id });
};

export const passwordResetRequest = async (req, res) => {
  const { error, value } = validators.passwordResetRequestSchema.validate(req.body);
  if (error) throw error;

  const result = await service.passwordResetRequest(value.email, req.tenantId);
  res.json({ success: true, data: result, requestId: req.id });
};

export const passwordReset = async (req, res) => {
  const { error, value } = validators.passwordResetSchema.validate(req.body);
  if (error) throw error;

  const result = await service.passwordReset(value.token, value.password);
  res.json({ success: true, data: result, requestId: req.id });
};

export const acceptInvite = async (req, res) => {
  const { error, value } = validators.inviteAcceptSchema.validate(req.body);
  if (error) throw error;

  const result = await service.acceptInvite(value);
  res.json({ success: true, data: result, requestId: req.id });
};

export const signupStatus = async (req, res) => {
  const code = typeof req.query.code === 'string' ? req.query.code.toLowerCase() : '';
  const data = code ? await service.getClientSignupStatus(code) : service.getSignupStatus();
  res.json({ success: true, data, requestId: req.id });
};

export const register = async (req, res) => {
  const { error, value } = validators.registerSchema.validate(req.body);
  if (error) throw error;

  const result = await service.register(value);
  res.status(202).json({ success: true, data: result, requestId: req.id });
};

export const verifyRegistration = async (req, res) => {
  const { error, value } = validators.registerVerifySchema.validate(req.body);
  if (error) throw error;

  const result = await service.verifyRegistration(value.token);
  res.status(201).json({ success: true, data: result, requestId: req.id });
};

export const getMe = async (req, res) => {
  const user = await service.getMe(req.user.sub, req.tenantId);
  res.json({ success: true, data: user, requestId: req.id });
};

export const updateProfile = async (req, res) => {
  const data = await service.updateProfile(req.user.sub, req.user.tenantId, req.body);
  res.json({ success: true, data, requestId: req.id });
};

export const changePassword = async (req, res) => {
  const { currentPassword, newPassword } = req.body;
  if (!currentPassword || !newPassword) {
    return res.status(400).json({ success: false, error: { code: 'VALIDATION_ERROR', message: 'currentPassword and newPassword are required' } });
  }
  await service.changePassword(req.user.sub, req.user.tenantId, currentPassword, newPassword);
  res.json({ success: true, data: { message: 'Password changed successfully' }, requestId: req.id });
};
