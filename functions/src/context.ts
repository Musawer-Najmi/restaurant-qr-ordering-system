import type { CollectionReference, Timestamp, Transaction } from 'firebase-admin/firestore';
import { HttpsError, type FunctionsErrorCode } from 'firebase-functions/v2/https';
import type { Role } from './shared.js';

export type Args = Record<string, unknown>;
export type Member = { name: string; active: boolean; roles: Role[]; stations: string[] };
export type Ctx = {
  tx: Transaction;
  uid: string;
  member: Member | null;
  now: Timestamp;
  /** Account created or updated by `saveMember`, otherwise empty. */
  memberUid: string;
  col: (name: string) => CollectionReference;
  audit: (sessionId: string | null, data?: Record<string, unknown>) => void;
};
export type Op = (c: Ctx, a: Args) => Promise<Record<string, unknown>>;

export type SessionState = 'open' | 'bill_requested' | 'at_cashier' | 'closed';
export type Session = {
  tableId: string; tableLabel: string; state: SessionState; code: string;
  covers: number; waiterId: string; waiterName: string;
  total: number; revision: number; rounds: number; guestRounds: number; staffRounds: number;
  devices: number; stations: string[]; openedAt: Timestamp; billId: string | null; claimedBy: string | null;
};

/** `reason` is a stable key the client translates. The message is for staff. */
export function fail(
  reason: string, message: string,
  code: FunctionsErrorCode = 'failed-precondition', extra: Record<string, unknown> = {},
): never {
  throw new HttpsError(code, message, { reason, ...extra });
}

export function str(a: Args, key: string, max = 80, optional = false): string {
  const v = a[key];
  if (optional && (v === undefined || v === null || v === '')) return '';
  if (typeof v !== 'string' || !v.trim() || v.length > max) fail('bad_input', `Check the field "${key}".`, 'invalid-argument');
  return v.trim();
}
export function docId(a: Args, key: string): string {
  const v = str(a, key, 128);
  if (!/^[\w-]+$/.test(v)) fail('bad_input', `Check the field "${key}".`, 'invalid-argument');
  return v;
}
export function int(a: Args, key: string, min: number, max: number): number {
  const v = a[key];
  if (typeof v !== 'number' || !Number.isSafeInteger(v) || v < min || v > max) {
    fail('bad_input', `"${key}" must be a whole number from ${min} to ${max}.`, 'invalid-argument');
  }
  return v;
}

export const has = (c: Ctx, ...roles: Role[]) => !!c.member && roles.some((r) => c.member!.roles.includes(r));
export function need(c: Ctx, ...roles: Role[]) {
  if (!has(c, ...roles)) fail('no_role', 'Your account does not have access to this action.', 'permission-denied');
}
export const canServe = (c: Ctx, s: Session) => has(c, 'lead') || (has(c, 'waiter') && s.waiterId === c.uid);
export function needServe(c: Ctx, s: Session) {
  if (!canServe(c, s)) fail('not_assigned', `${s.tableLabel} is assigned to ${s.waiterName}. Ask the lead to reassign it.`, 'permission-denied');
}

export async function readSession(c: Ctx, id: string) {
  const ref = c.col('sessions').doc(id);
  const snap = await c.tx.get(ref);
  if (!snap.exists) fail('visit_closed', 'This visit is closed.');
  return { ref, id, s: snap.data() as Session };
}

const WINDOW = 600_000;
const ACTIONS = 20;

/** Who is acting on a visit: serving staff, or a guest device with a live grant. */
export async function actor(c: Ctx, sessionId: string, s: Session, alsoCashier = false) {
  if (canServe(c, s) || (alsoCashier && has(c, 'cashier'))) return { kind: 'staff' as const, touch: () => {} };
  const ref = c.col('sessions').doc(sessionId).collection('guests').doc(c.uid);
  const grant = await c.tx.get(ref);
  if (!grant.exists || grant.data()!.active !== true) {
    fail('no_access', 'This device has no access to the visit.', 'permission-denied');
  }
  const { windowStart = 0, windowCount = 0 } = grant.data()!;
  const fresh = c.now.toMillis() - windowStart > WINDOW;
  if (!fresh && windowCount >= ACTIONS) fail('slow_down', 'Too many requests from this device.', 'resource-exhausted');
  return {
    kind: 'guest' as const,
    touch: (extra: Record<string, unknown> = {}) => {
      c.tx.update(ref, {
        windowStart: fresh ? c.now.toMillis() : windowStart,
        windowCount: fresh ? 1 : windowCount + 1,
        ...extra,
      });
    },
  };
}
