import { createHash } from 'node:crypto';
import { initializeApp } from 'firebase-admin/app';
import { getFirestore, Timestamp } from 'firebase-admin/firestore';
import { HttpsError, onCall } from 'firebase-functions/v2/https';
import { REGION, VENUE } from './shared.js';
import { fail, type Args, type Ctx, type Member, type Op } from './context.js';
import * as visits from './visits.js';
import * as orders from './orders.js';
import * as billing from './billing.js';
import * as admin from './admin.js';

initializeApp();
const db = getFirestore();
const venue = db.doc(VENUE);

const ops: Record<string, Op> = { ...visits.ops, ...orders.ops, ...billing.ops, ...admin.ops };
const DAY = 86_400_000;

/**
 * Every business change goes through this one callable, so the venue keeps a
 * single warm instance instead of one cold start per command.
 */
export const command = onCall(
  {
    region: REGION,
    memory: '256MiB',
    maxInstances: 5,
    concurrency: 80,
    enforceAppCheck: process.env.ENFORCE_APP_CHECK === 'true',
  },
  async (req) => {
    const uid = req.auth?.uid;
    if (!uid) throw new HttpsError('unauthenticated', 'Sign in first.');
    const { op, id, args } = (req.data ?? {}) as { op?: unknown; id?: unknown; args?: unknown };
    if (typeof id !== 'string' || !/^[\w-]{8,64}$/.test(id)) fail('bad_input', 'Missing command id.');
    const input = (args && typeof args === 'object' ? args : {}) as Args;
    const commandRef = venue.collection('commands').doc(`${uid}_${id}`);

    if (op === 'checkCommand') {
      const prior = await commandRef.get();
      return { found: prior.exists, result: prior.data()?.result ?? null };
    }
    if (typeof op !== 'string' || !Object.hasOwn(ops, op)) fail('bad_input', 'Unknown command.');

    const digest = createHash('sha256').update(JSON.stringify([op, { ...input, password: undefined }])).digest('hex');
    const memberRef = venue.collection('members').doc(uid);
    // Auth accounts live outside Firestore, so they are settled before the transaction.
    const memberUid = op === 'saveMember' ? await admin.syncAccount(venue, uid, input) : '';

    const outcome = await db.runTransaction(async (tx) => {
      const [prior, memberSnap] = await tx.getAll(commandRef, memberRef);
      if (prior.exists) {
        if (prior.data()!.digest !== digest) fail('already_accepted', 'This command was already accepted with other contents.');
        return { result: prior.data()!.result };
      }
      const member = memberSnap.exists && memberSnap.data()!.active === true
        ? (memberSnap.data() as Member) : null;
      const now = Timestamp.now();
      const ctx: Ctx = {
        tx, uid, member, now, memberUid,
        col: (name) => venue.collection(name),
        audit: (sessionId, data) => {
          tx.create(venue.collection('events').doc(), { op, actor: uid, sessionId, at: now, ...data });
        },
      };
      const result = await ops[op](ctx, input);
      if ('denied' in result) return { denied: String(result.denied) };
      tx.create(commandRef, { op, digest, result, at: now, expireAt: Timestamp.fromMillis(now.toMillis() + 30 * DAY) });
      return { result };
    });

    // Thrown after the commit so that the failed-attempt counter is kept.
    if ('denied' in outcome) fail(outcome.denied!, 'The visit code does not match.', 'permission-denied');
    return outcome.result;
  },
);
