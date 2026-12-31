import jwt from 'jsonwebtoken';
import redis from '../../config/redis.js';
import { config } from '../../config/index.js';
import { AppError } from '../errors/AppError.js';
import { isRevoked } from '../utils/sessions.js';

export const authenticate = async (req, res, next) => {
  const authHeader = req.headers.authorization;
  // EventSource cannot set headers, so the notification stream alone takes ?token=
  const isStream = req.baseUrl.endsWith('/notifications') && req.path === '/stream';
  const token = authHeader?.startsWith('Bearer ')
    ? authHeader.slice(7)
    : isStream ? req.query.token : undefined;

  if (!token) {
    throw new AppError('UNAUTHORIZED', 'Missing authorization token', 401);
  }

  let payload;
  try {
    payload = jwt.verify(token, config.jwtPublicKey, { algorithms: ['RS256'] });
  } catch (err) {
    if (err.name === 'TokenExpiredError') {
      throw new AppError('TOKEN_EXPIRED', 'Token has expired', 401);
    }
    throw new AppError('UNAUTHORIZED', 'Invalid token', 401);
  }

  const blocked = await redis.get(`blocklist:${payload.jti}`);
  if (blocked || await isRevoked(payload)) {
    throw new AppError('TOKEN_REVOKED', 'Token has been revoked', 401);
  }

  req.user = {
    sub: payload.sub,
    tenantId: payload.tenantId,
    role: payload.role,
    permissions: payload.permissions || [],
    jti: payload.jti,
    exp: payload.exp,
  };

  next();
};
