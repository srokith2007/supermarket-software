import type { ApiResult, AppErrorPayload } from '../../src/shared/types';

export class AppError extends Error {
  public readonly code: string;
  public readonly details?: Record<string, unknown>;

  constructor(code: string, message: string, details?: Record<string, unknown>) {
    super(message);
    this.name = 'AppError';
    this.code = code;
    this.details = details;
  }

  toPayload(): AppErrorPayload {
    return {
      code: this.code,
      message: this.message,
      details: this.details,
    };
  }
}

export function mapSqliteError(err: unknown): AppError {
  if (err instanceof AppError) return err;
  const e = err as { code?: string; message?: string };
  const msg = e?.message || 'Unexpected database error';
  console.error('[DATABASE ERROR DETAILS]', {
  code: e?.code,
  message: msg,
});

  if (e?.code === 'SQLITE_CONSTRAINT_UNIQUE' || msg.includes('UNIQUE constraint failed')) {
    return new AppError('DUPLICATE_RECORD', 'A record with this unique identifier already exists.', {
      detail: msg,
    });
  }
  if (e?.code === 'SQLITE_CONSTRAINT_FOREIGNKEY' || msg.includes('FOREIGN KEY constraint failed')) {
    return new AppError('FOREIGN_KEY_ERROR', 'Referenced record does not exist or cannot be removed.', {
      detail: msg,
    });
  }
  if (e?.code === 'SQLITE_BUSY') {
    return new AppError('DB_BUSY', 'Database is busy processing another operation. Please retry.', {
      detail: msg,
    });
  }
  return new AppError('INTERNAL_ERROR', msg);
}

export async function wrapIpc<T>(fn: () => T | Promise<T>): Promise<ApiResult<T>> {
  try {
    const data = await fn();
    return { ok: true, data };
  } catch (err) {
    const appErr = mapSqliteError(err);
    return { ok: false, error: appErr.toPayload() };
  }
}
