import multer from 'multer';
import { AppError } from '../errors/AppError.js';

export const RECEIPT_MAX_BYTES = 10 * 1024 * 1024;

// Held in memory so the content can be checked before anything is written to disk
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: RECEIPT_MAX_BYTES, files: 1, fields: 0 },
}).single('receipt');

export const receiptUpload = (req, res, next) => {
  upload(req, res, (err) => {
    if (!err) return next();
    const message = err.code === 'LIMIT_FILE_SIZE'
      ? 'Receipt must be 10 MB or smaller'
      : 'Send a single file in the "receipt" field';
    next(new AppError('VALIDATION_ERROR', message, 400));
  });
};
