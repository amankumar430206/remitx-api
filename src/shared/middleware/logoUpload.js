import multer from 'multer';
import { AppError } from '../errors/AppError.js';

export const LOGO_MAX_BYTES = 512 * 1024;

// Held in memory: the image is validated and stored in the DB, never written to disk
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: LOGO_MAX_BYTES, files: 1, fields: 0 },
}).single('logo');

// Accepts one file in the multipart field "logo" and reports multer failures as 400s
export const logoUpload = (req, res, next) => {
  upload(req, res, (err) => {
    if (!err) return next();
    const message = err.code === 'LIMIT_FILE_SIZE'
      ? `Logo must be ${LOGO_MAX_BYTES / 1024} KB or smaller`
      : 'Send a single image file in the "logo" field';
    next(new AppError('VALIDATION_ERROR', message, 400));
  });
};
