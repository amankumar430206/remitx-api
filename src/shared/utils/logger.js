import winston from 'winston';
import { config } from '../../config/index.js';

// Call sites use logger.info({ fields }, 'text'), but Winston expects the text first.
// Move the text into `message` and the fields to the top level.
// Object-only calls (the request logger) have no text, so they are labelled 'request'.
const objectFirst = winston.format((info) => {
  if (info.message === null || typeof info.message !== 'object') return info;
  const { message: fields, ...rest } = info;
  const text = info[Symbol.for('splat')]?.[0];
  return Object.assign(info, fields, rest, {
    message: typeof text === 'string' ? text : 'request',
  });
});

export const logger = winston.createLogger({
  level: config.logLevel,
  format: winston.format.combine(
    objectFirst(),
    winston.format.timestamp(),
    winston.format.errors({ stack: true }),
    winston.format.json(),
  ),
  transports: [
    new winston.transports.Console({
      format: config.nodeEnv === 'development'
        ? winston.format.combine(winston.format.colorize(), winston.format.simple())
        : winston.format.json(),
    }),
  ],
});
