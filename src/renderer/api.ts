import type { ApiResult, AppApi } from '@shared/types';

export function unwrap<T>(res: ApiResult<T>): T {
  if (!res.ok) {
    throw new Error(res.error.message || 'Operation failed');
  }
  return res.data;
}

export const api: AppApi = window.api;
