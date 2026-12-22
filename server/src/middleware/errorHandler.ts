import type { Request, Response, NextFunction } from 'express';
import type { AuthenticatedRequest } from '../types/index.js';
import { errorReporterService } from '../services/error-reporter.service.js';

export class AppError extends Error {
  public statusCode: number;
  public code: string;
  public details?: unknown;

  constructor(statusCode: number, code: string, message: string, details?: unknown) {
    super(message);
    this.name = 'AppError';
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
  }
}

/**
 * Shape of the errors thrown by Express body parsers. They are not AppErrors,
 * and treating them as 500s both misleads clients and hides abuse: an oversized
 * body is a 413, malformed JSON is a 400, and an unsupported charset is a 415.
 */
interface BodyParserError extends Error {
  type?: string;
  status?: number;
  statusCode?: number;
  limit?: number;
}

function asBodyParserError(err: unknown): BodyParserError | null {
  if (!err || typeof err !== 'object') return null;
  const candidate = err as BodyParserError;
  if (!candidate.type) return null;
  return candidate;
}

export function errorHandler(err: unknown, req: AuthenticatedRequest, res: Response, _next: NextFunction): void {
  const correlationId = req.correlationId;

  // Response already started (or aborted): nothing sane can be written, and
  // touching headers here would throw a second error.
  if (res.headersSent) {
    return;
  }

  const parserError = asBodyParserError(err);
  if (parserError) {
    const map: Record<string, { status: number; code: string; message: string }> = {
      'entity.too.large': {
        status: 413,
        code: 'PAYLOAD_TOO_LARGE',
        message: 'The request body exceeds the allowed size.',
      },
      'entity.parse.failed': {
        status: 400,
        code: 'INVALID_JSON',
        message: 'The request body is not valid JSON.',
      },
      'encoding.unsupported': {
        status: 415,
        code: 'UNSUPPORTED_ENCODING',
        message: 'The request body encoding is not supported.',
      },
      'request.aborted': {
        status: 400,
        code: 'REQUEST_ABORTED',
        message: 'The request was aborted before the body was received.',
      },
    };
    const mapped = (parserError.type ? map[parserError.type] : undefined) ?? {
      status: 400,
      code: 'BAD_REQUEST',
      message: 'The request body could not be read.',
    };
    res.status(mapped.status).json({
      success: false,
      error: { code: mapped.code, message: mapped.message, correlationId },
    });
    return;
  }

  if (err instanceof AppError) {
    res.status(err.statusCode).json({
      success: false,
      error: {
        code: err.code,
        message: err.message,
        details: err.details,
        correlationId,
      },
    });
    return;
  }

  // Errors carrying an explicit 4xx status (framework-thrown) are reported as
  // client errors instead of being swallowed into a 500.
  const status = (err as { status?: number; statusCode?: number })?.status ??
    (err as { statusCode?: number })?.statusCode;
  if (typeof status === 'number' && status >= 400 && status < 500) {
    res.status(status).json({
      success: false,
      error: {
        code: 'BAD_REQUEST',
        message: 'The request could not be processed.',
        correlationId,
      },
    });
    return;
  }

  console.error('[UNHANDLED_ERROR]', {
    correlationId,
    error: err instanceof Error ? { message: err.message, stack: err.stack } : err,
  });

  // Optional Sentry forwarding: exception metadata only, never the body.
  errorReporterService.captureException(err, {
    route: req.path,
    method: req.method,
    correlationId,
    statusCode: 500,
  });

  res.status(500).json({
    success: false,
    error: {
      code: 'INTERNAL_SERVER_ERROR',
      message: 'An unexpected internal error occurred. Please contact support.',
      correlationId,
    },
  });
}
