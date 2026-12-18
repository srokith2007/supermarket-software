import { AppError, wrapIpc } from '../errors';
import type { IpcChannel } from '../../../src/shared/channels';
import { getCurrentUser } from './authService';
import { CHANNEL_ACCESS, canAccess } from './permissions';

function stripCosts(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stripCosts);
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(Object.entries(value)
    .filter(([key]) => key !== 'purchaseRatePaise')
    .map(([key, v]) => [key, stripCosts(v)]));
}

/** Checks permission before running a handler, and removes purchase costs for employees. */
export async function guard(channel: IpcChannel, run: () => unknown): Promise<unknown> {
  // Public channels must not count as activity, or status polling would defeat the idle lock.
  if (CHANNEL_ACCESS[channel] === 'PUBLIC') return run();
  const user = getCurrentUser(false);
  if (!canAccess(channel, user?.role ?? null)) {
    return wrapIpc(() => {
      throw new AppError(user ? 'FORBIDDEN' : 'AUTH_REQUIRED',
        user ? 'Owner access is required.' : 'Please sign in to continue.');
    });
  }
  const activeUser = getCurrentUser();
  if (!activeUser) {
    return wrapIpc(() => {
      throw new AppError('AUTH_REQUIRED', 'Please sign in to continue.');
    });
  }
  const result = await run();
  return activeUser.role === 'EMPLOYEE' ? stripCosts(result) : result;
}
