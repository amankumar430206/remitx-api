import multer from 'multer';
import { AppError } from '../errors/AppError.js';

export const RECEIPT_MAX_BYTES = 10 * 1024 * 1024;

const FILE_TYPES = [
  { mimetype: 'image/png',       ext: '.png', magic: Buffer.from([0x89, 0x50, 0x4e, 0x47]) },
  { mimetype: 'image/jpeg',      ext: '.jpg', magic: Buffer.from([0xff, 0xd8, 0xff]) },
  { mimetype: 'application/pdf', ext: '.pdf', magic: Buffer.from('%PDF-') },
];

// The stored type comes from the file's first bytes, not from its name or declared type
export const detectReceiptType = (file) => {
  if (!file) throw new AppError('VALIDATION_ERROR', 'No file uploaded', 400);
  const type = FILE_TYPES.find((t) => file.buffer.subarray(0, t.magic.length).equals(t.magic));
  if (!type) throw new AppError('VALIDATION_ERROR', 'Receipt must be a JPG, PNG or PDF file', 400);
  return type;
};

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
