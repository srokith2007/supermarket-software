import crypto from 'crypto';
import { hash, verify } from '@node-rs/argon2';
import { getDb } from '../../db/connection';
import { writeAuditLog } from '../audit';
import { AppError } from '../errors';
import { isPinConfigured, unlockSession } from '../security';
import type { Role } from './permissions';
import { actor } from './actor';

export interface AuthUser { id: number; email: string; name: string; role: Role; isActive: boolean; }
interface UserRow {
  id: number; email: string; name: string; role: Role; is_active: number;
  password_hash: string; failed_attempts: number; locked_until: number;
}

const ARGON = { memoryCost: 19456, timeCost: 2, parallelism: 1 };
const MAX_ATTEMPTS = 5;
const LOCK_MS = 5 * 60_000;
const IDLE_MS = 15 * 60_000;
const MAX_SESSION_MS = 12 * 60 * 60_000;

// Held only in main-process memory: closing the app signs everyone out.
let session: { userId: number; startedAt: number; lastActiveAt: number } | null = null;

const toUser = (r: UserRow): AuthUser =>
  ({ id: r.id, email: r.email, name: r.name, role: r.role, isActive: r.is_active === 1 });
const sha256 = (v: string) => crypto.createHash('sha256').update(v).digest('hex');
const findByEmail = (email: unknown) =>
  getDb().prepare('SELECT * FROM users WHERE email = ?').get(cleanEmail(email)) as UserRow | undefined;

function cleanEmail(email: unknown): string {
  const e = String(email ?? '').trim().toLowerCase();
  if (e.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e)) {
    throw new AppError('VALIDATION_ERROR', 'Enter a valid email address.');
  }
  return e;
}

function checkPassword(password: unknown): string {
  if (typeof password !== 'string' || password.length < 8 || password.length > 128) {
    throw new AppError('VALIDATION_ERROR', 'Password must be 8 to 128 characters.');
  }
  return password;
}

async function insertUser(email: unknown, name: unknown, password: unknown, role: Role) {
  const mail = cleanEmail(email);
  const cleanName = String(name ?? '').trim();
  if (!cleanName) throw new AppError('VALIDATION_ERROR', 'Name is required.');
  const passwordHash = await hash(checkPassword(password), ARGON);
  const now = new Date().toISOString();
  const res = getDb().prepare(
    'INSERT INTO users (email, name, role, password_hash, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)'
  ).run(mail, cleanName, role, passwordHash, now, now);
  const id = Number(res.lastInsertRowid);
  writeAuditLog('USER_CREATED', 'USER', id, { role });
  return id;
}

function createRecoveryCodes(userId: number): string[] {
  const db = getDb();
  const codes = Array.from({ length: 8 }, () =>
    crypto.randomBytes(8).toString('hex').toUpperCase());
  db.transaction(() => {
    db.prepare('DELETE FROM recovery_codes WHERE user_id = ?').run(userId);
    const add = db.prepare('INSERT INTO recovery_codes (user_id, code_hash) VALUES (?, ?)');
    for (const code of codes) add.run(userId, sha256(code));
  })();
  return codes;
}

export function needsOwnerSetup(): boolean {
  return !getDb().prepare("SELECT 1 FROM users WHERE role = 'OWNER'").get();
}

export async function createOwner(input: {
  email: string; name: string; password: string; currentPin?: string;
}): Promise<{ recoveryCodes: string[] }> {
  if (!needsOwnerSetup()) throw new AppError('FORBIDDEN', 'An owner account already exists.');
  if (isPinConfigured()) unlockSession(String(input.currentPin ?? ''));
  // A unique index allows only one owner, even if two requests race.
  const id = await insertUser(input.email, input.name, input.password, 'OWNER');
  return { recoveryCodes: createRecoveryCodes(id) };
}

/** Counts the attempt before checking it, so parallel guesses cannot skip the limit. */
function reserveAttempt(row: UserRow | undefined): UserRow {
  const invalid = new AppError('AUTH_ERROR', 'Invalid credentials, or the account is temporarily locked.');
  if (!row || row.is_active !== 1 || row.locked_until > Date.now()) throw invalid;
  const attempts = row.failed_attempts + 1;
  const locked = attempts >= MAX_ATTEMPTS;
  getDb().prepare('UPDATE users SET failed_attempts = ?, locked_until = ? WHERE id = ?')
    .run(locked ? 0 : attempts, locked ? Date.now() + LOCK_MS : 0, row.id);
  return row;
}

function clearAttempts(id: number): void {
  getDb().prepare('UPDATE users SET failed_attempts = 0, locked_until = 0 WHERE id = ?').run(id);
}

export async function login(email: string, password: string): Promise<AuthUser> {
  logout();
  const row = reserveAttempt(findByEmail(email));
  if (!(await verify(row.password_hash, String(password)))) {
    writeAuditLog('LOGIN_FAILED', 'USER', row.id);
    throw new AppError('AUTH_ERROR', 'Invalid credentials, or the account is temporarily locked.');
  }
  clearAttempts(row.id);
  session = { userId: row.id, startedAt: Date.now(), lastActiveAt: Date.now() };
  actor.id = row.id;
  writeAuditLog('LOGIN', 'USER', row.id);
  return toUser(row);
}

export function logout(): void {
  if (session) writeAuditLog('LOGOUT', 'USER', session.userId);
  session = null;
  actor.id = null;
}

/** Role is read from the database on every call, never taken from the renderer. */
export function getCurrentUser(touch = true): AuthUser | null {
  if (!session) return null;
  const now = Date.now();
  const row = getDb().prepare('SELECT * FROM users WHERE id = ?').get(session.userId) as UserRow | undefined;
  if (!row || row.is_active !== 1 || now - session.lastActiveAt > IDLE_MS
      || now - session.startedAt > MAX_SESSION_MS) {
    logout();
    return null;
  }
  if (touch) session.lastActiveAt = now;
  return toUser(row);
}

export function requireOwner(): AuthUser {
  const user = getCurrentUser();
  if (user?.role !== 'OWNER') throw new AppError('FORBIDDEN', 'Owner access is required.');
  return user;
}

export function listEmployees(): AuthUser[] {
  requireOwner();
  return (getDb().prepare("SELECT * FROM users WHERE role = 'EMPLOYEE' AND is_active = 1 ORDER BY name").all() as UserRow[])
    .map(toUser);
}

export async function createEmployee(input: { email: string; name: string; password: string }) {
  requireOwner();
  return { id: await insertUser(input.email, input.name, input.password, 'EMPLOYEE') };
}

export async function updateEmployee(
  id: number,
  patch: { password?: string; isActive?: boolean; deleted?: boolean }
) {
  requireOwner();
  const db = getDb();
  if (!db.prepare("SELECT 1 FROM users WHERE id = ? AND role = 'EMPLOYEE'").get(id)) {
    throw new AppError('NOT_FOUND', 'Employee not found.');
  }
  if (patch.deleted) {
    if (patch.password !== undefined || patch.isActive !== undefined) {
      throw new AppError('VALIDATION_ERROR', 'Account deletion cannot be combined with other employee updates.');
    }
    db.prepare(`
      UPDATE users
      SET is_active = 0, failed_attempts = 0, locked_until = 0, updated_at = ?
      WHERE id = ? AND role = 'EMPLOYEE'
    `).run(new Date().toISOString(), id);
    writeAuditLog('USER_DELETED', 'USER', id, { archived: true });
    return;
  }
  if (patch.password !== undefined) {
    const passwordHash = await hash(checkPassword(patch.password), ARGON);
    db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(passwordHash, id);
    clearAttempts(id);
  }
  if (patch.isActive !== undefined) {
    db.prepare('UPDATE users SET is_active = ? WHERE id = ?').run(patch.isActive ? 1 : 0, id);
  }
  writeAuditLog('USER_UPDATED', 'USER', id, { fields: Object.keys(patch) });
}

export async function resetWithRecoveryCode(email: string, code: string, newPassword: string) {
  checkPassword(newPassword);
  const row = reserveAttempt(findByEmail(email));
  const passwordHash = await hash(newPassword, ARGON);
  const db = getDb();
  db.transaction(() => {
    const used = db.prepare('DELETE FROM recovery_codes WHERE user_id = ? AND code_hash = ?')
      .run(row.id, sha256(String(code).replace(/[\s-]/g, '').toUpperCase()));
    if (used.changes !== 1) {
      throw new AppError('AUTH_ERROR', 'Invalid credentials, or the account is temporarily locked.');
    }
    db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(passwordHash, row.id);
  })();
  clearAttempts(row.id);
  logout();
  writeAuditLog('PASSWORD_RECOVERED', 'USER', row.id);
}
