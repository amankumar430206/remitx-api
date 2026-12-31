import db from '../../config/database.js';
import redis from '../../config/redis.js';

// Outlives any access token issued before the mark
const ACCESS_TTL_SECONDS = 15 * 60;
const key = (userId) => `revoked:${userId}`;

// Rejects the user's current access tokens. Their refresh tokens still work, so a
// signed-in client picks up a new token with up-to-date permissions.
export const revokeAccess = async (userId) => redis.setex(key(userId), ACCESS_TTL_SECONDS, Date.now());

// Signs the user out everywhere
export const revokeSessions = async (userId, trx = db) => {
  await trx('refresh_tokens').where({ user_id: userId }).delete();
  await revokeAccess(userId);
};

export const isRevoked = async ({ sub, issuedAt = 0 }) => issuedAt < Number(await redis.get(key(sub)) ?? 0);
