import multer from 'multer';
import type { Request, Response, NextFunction } from 'express';
import type { AuthenticatedRequest } from '../types/index.js';

/**
 * Centralized upload handling (F5). Every multer route must go through
 * `handleUpload` so gateway failures map to safe, consistent responses:
 * - fileFilter rejections (wrong MIME) -> 415, no internal detail
 * - LIMIT_FILE_SIZE -> 413
 * - malformed multipart / other MulterError -> 400
 * - unexpected errors -> 500 generic (never err.message, which can leak paths)
 */
function multerErrorToResponse(err: any, req: AuthenticatedRequest, res: Response): void {
  const correlationId = req.correlationId;
  if (err?.code === 'LIMIT_FILE_SIZE') {
    res.status(413).json({
      success: false,
      error: { code: 'FILE_TOO_LARGE', message: 'Uploaded file exceeds the size limit.', correlationId },
    });
    return;
  }
  if (err?.message && String(err.message).startsWith('UNSUPPORTED_')) {
    res.status(415).json({
      success: false,
      error: {
        code: String(err.message).split(':')[0],
        message: 'Unsupported file type for this upload.',
        correlationId,
      },
    });
    return;
  }
  if (err instanceof multer.MulterError) {
    res.status(400).json({
      success: false,
      error: { code: 'MALFORMED_UPLOAD', message: 'The upload request could not be processed.', correlationId },
    });
    return;
  }
  res.status(500).json({
    success: false,
    error: { code: 'UPLOAD_FAILED', message: 'The upload could not be processed.', correlationId },
  });
}

function handleUpload(upload: multer.Multer) {
  return {
    single: (field: string) => (req: Request, res: Response, next: NextFunction) => {
      upload.single(field)(req as any, res as any, (err: any) => {
        if (err) {
          multerErrorToResponse(err, req as AuthenticatedRequest, res);
          return;
        }
        next();
      });
    },
  };
}

const audioFilter = (_req: Request, file: Express.Multer.File, cb: multer.FileFilterCallback) => {
  if (file.mimetype.startsWith('audio/')) return cb(null, true);
  return cb(new Error(`UNSUPPORTED_AUDIO_TYPE: voice input must be audio (received '${file.mimetype}')`));
};

/** Voice-note uploads: memory storage, 15MB cap, single file, audio/* only. */
export const voiceUpload = handleUpload(
  multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 15 * 1024 * 1024, files: 1 },
    fileFilter: audioFilter,
  })
);
