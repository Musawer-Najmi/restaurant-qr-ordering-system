import { randomInt } from 'node:crypto';
import { FieldValue, Timestamp } from 'firebase-admin/firestore';
import { GUEST_CALLS, LIMITS, type CallType } from './shared.js';
import {
  actor, canServe, docId, fail, has, int, need, needServe, readSession, str,
  type Args, type Ctx, type Member, type Op, type Session,
} from './context.js';

const newCode = () => String(randomInt(1_000_000)).padStart(6, '0');
const DAY = 86_400_000;
const JOIN_WINDOW = 600_000;
const TRIES_PER_DEVICE = 5;
const TRIES_PER_TABLE = 30;

async function readWaiter(c: Ctx, waiterId: string) {
  const m = (await c.tx.get(c.col('members').doc(waiterId))).data() as Member | undefined;
  if (!m?.active || !(m.roles.includes('waiter') || m.roles.includes('lead'))) {
    fail('bad_waiter', 'Choose an active waiter.');
  }
  return m;
}

export const EMPTY_TABLE = {
  sessionId: null, covers: 0, waiterId: null, waiterName: '', total: 0,
  openedAt: null, lastOrderAt: null, ready: 0, readySince: null, issues: 0,
};

/** Ends guest access, closes calls and sends the table to cleaning. Reads first, returns the writes. */
export async function prepareClose(c: Ctx, sessionId: string, s: Session) {
  const [guests, calls] = await Promise.all([
    c.tx.get(c.col('sessions').doc(sessionId).collection('guests').where('active', '==', true)),
    c.tx.get(c.col('requests').where('sessionId', '==', sessionId).where('status', 'in', ['open', 'accepted'])),
  ]);
  return (day: string) => {
    guests.forEach((g) => { c.tx.update(g.ref, { active: false }); });
    calls.forEach((r) => { c.tx.update(r.ref, { status: 'done', resolvedAt: c.now }); });
    c.tx.update(c.col('sessions').doc(sessionId), { state: 'closed', closedAt: c.now, closedDate: day });
    c.tx.update(c.col('guestViews').doc(sessionId), { state: 'closed', calls: {} });
    c.tx.update(c.col('tables').doc(s.tableId), { ...EMPTY_TABLE, state: 'cleaning' });
  };
}

type Table = { state: string; label: string; sessionId: string | null };

/** Writes a new visit for a table the caller has already read and found available. */
function startVisit(c: Ctx, tableId: string, table: Table, covers: number, waiterId: string, waiterName: string) {
  const ref = c.col('sessions').doc();
  const code = newCode();
  c.tx.create(ref, {
    tableId, tableLabel: table.label, state: 'open', code, covers,
    waiterId, waiterName, total: 0, revision: 1, rounds: 0, guestRounds: 0, staffRounds: 0,
    devices: 0, stations: [], openedAt: c.now, billRequestedAt: null, billId: null, claimedBy: null, claimedName: '',
  });
  c.tx.create(c.col('guestViews').doc(ref.id), {
    tableLabel: table.label, state: 'open', total: 0, revision: 1, billRef: null, calls: {},
  });
  c.tx.update(c.col('tables').doc(tableId), {
    ...EMPTY_TABLE, state: 'occupied', sessionId: ref.id, covers, waiterId, waiterName, openedAt: c.now,
  });
  return { ref, code };
}

function grantAccess(c: Ctx, sessionId: string, uid: string, kind: 'phone' | 'tablet') {
  c.tx.set(c.col('sessions').doc(sessionId).collection('guests').doc(uid), {
    active: true, kind, joinedAt: c.now, orderIds: [], windowStart: 0, windowCount: 0,
    expireAt: Timestamp.fromMillis(c.now.toMillis() + 30 * DAY),
  });
  c.tx.update(c.col('sessions').doc(sessionId), { devices: FieldValue.increment(1) });
}

/** Guests name a table by its QR code or by the label printed on it. */
async function findTable(c: Ctx, a: Args) {
  if (a.tableId) {
    const snap = await c.tx.get(c.col('tables').doc(docId(a, 'tableId')));
    return snap.exists ? snap : null;
  }
  const label = str(a, 'tableLabel', 8).toUpperCase().replace(/\s/g, '');
  return (await c.tx.get(c.col('tables').where('label', '==', label).limit(1))).docs[0] ?? null;
}

const openVisit: Op = async (c, a) => {
  need(c, 'host', 'waiter', 'lead');
  const tableId = docId(a, 'tableId');
  const covers = int(a, 'covers', 1, 50);
  const waiterId = a.waiterId ? docId(a, 'waiterId') : c.uid;
  const tableRef = c.col('tables').doc(tableId);
  const table = (await c.tx.get(tableRef)).data();
  const waiter = await readWaiter(c, waiterId);
  if (!table) fail('bad_input', 'That table does not exist.', 'not-found');
  if (table.state !== 'available') fail('table_busy', `${table.label} is not available.`);

  const { ref, code } = startVisit(c, tableId, table as Table, covers, waiterId, waiter.name);
  c.audit(ref.id, { tableId, covers, waiterId });
  return { sessionId: ref.id, code, revision: 1 };
};

const joinVisit: Op = async (c, a) => {
  const code = str(a, 'code', 12);
  const kind = a.kind === 'tablet' ? 'tablet' : 'phone';
  const table = await findTable(c, a);
  const limitRefs = [`device_${c.uid}`, `table_${table?.id ?? 'unknown'}`].map((id) => c.col('limits').doc(id));
  const [device, tableLimit] = await c.tx.getAll(...limitRefs);
  const now = c.now.toMillis();
  const tries = [device, tableLimit].map((d) => {
    const { start = 0, count = 0 } = d.data() ?? {};
    return now - start > JOIN_WINDOW ? { start: now, count: 0 } : { start, count };
  });
  if (tries[0].count >= TRIES_PER_DEVICE || tries[1].count >= TRIES_PER_TABLE) {
    fail('too_many_tries', 'Too many wrong codes. Ask a member of staff.', 'resource-exhausted');
  }
  const sessionId = table?.data()?.sessionId as string | undefined;
  const s = sessionId ? (await c.tx.get(c.col('sessions').doc(sessionId))).data() as Session : undefined;
  if (!sessionId || !s || s.code !== code) {
    // One answer for every mismatch, so a printed QR never reveals occupancy.
    tries.forEach((t, i) => c.tx.set(limitRefs[i], {
      start: t.start, count: t.count + 1, expireAt: Timestamp.fromMillis(now + DAY),
    }));
    return { denied: 'bad_code' };
  }
  const grantRef = c.col('sessions').doc(sessionId).collection('guests').doc(c.uid);
  const grant = await c.tx.get(grantRef);
  if (grant.data()?.active) return { sessionId };
  if (s.state !== 'open') fail('ordering_paused', 'The bill was requested, so new devices cannot join.');
  if (s.devices >= LIMITS.devicesPerVisit) fail('too_many_devices', 'This visit has reached its device limit.');
  grantAccess(c, sessionId, c.uid, kind);
  c.audit(sessionId, { kind });
  return { sessionId };
};

const ASKS_PER_WINDOW = 5;

/** A walk-in asks staff to open ordering. The answer never says whether the table is in use. */
const askToSit: Op = async (c, a) => {
  const covers = int(a, 'covers', 1, 50);
  const table = await findTable(c, a);
  if (!table) fail('bad_table', 'There is no table with that name.', 'not-found');
  const ref = c.col('arrivals').doc(c.uid);
  const { windowStart = 0, windowCount = 0 } = (await c.tx.get(ref)).data() ?? {};
  const now = c.now.toMillis();
  const fresh = now - windowStart > JOIN_WINDOW;
  if (!fresh && windowCount >= ASKS_PER_WINDOW) fail('slow_down', 'Too many requests from this device.', 'resource-exhausted');
  c.tx.set(ref, {
    tableId: table.id, tableLabel: table.data()!.label, covers, status: 'waiting', sessionId: null, askedAt: c.now,
    windowStart: fresh ? now : windowStart, windowCount: fresh ? 1 : windowCount + 1,
    expireAt: Timestamp.fromMillis(now + DAY),
  });
  c.audit(null, { tableId: table.id, covers });
  return { status: 'waiting' };
};

/** Staff confirm that the person asking really sits there. Opens the visit, or adds the phone to the running one. */
const answerArrival: Op = async (c, a) => {
  need(c, 'host', 'waiter', 'lead');
  const guestId = docId(a, 'guestId');
  const ref = c.col('arrivals').doc(guestId);
  const arrival = (await c.tx.get(ref)).data();
  if (arrival?.status !== 'waiting') fail('stale', 'Someone already answered this guest.');
  if (a.accept !== true) {
    c.tx.update(ref, { status: 'declined' });
    c.audit(null, { guestId, accepted: false });
    return { status: 'declined' };
  }
  const table = (await c.tx.get(c.col('tables').doc(arrival.tableId))).data() as Table | undefined;
  let sessionId: string;
  if (table?.state === 'available') {
    const waiterId = a.waiterId ? docId(a, 'waiterId') : c.uid;
    const waiter = await readWaiter(c, waiterId);
    sessionId = startVisit(c, arrival.tableId, table, arrival.covers, waiterId, waiter.name).ref.id;
  } else if (table?.state === 'occupied' && table.sessionId) {
    sessionId = table.sessionId;
    const s = (await c.tx.get(c.col('sessions').doc(sessionId))).data() as Session;
    if (!has(c, 'host')) needServe(c, s);
    if (s.devices >= LIMITS.devicesPerVisit) fail('too_many_devices', 'This visit has reached its device limit.');
  } else {
    fail('table_busy', `${arrival.tableLabel} is not ready. Finish its bill or cleaning first.`);
  }
  grantAccess(c, sessionId, guestId, 'phone');
  c.tx.update(ref, { status: 'accepted', sessionId });
  c.audit(sessionId, { guestId, accepted: true });
  return { status: 'accepted', sessionId };
};

const rotateCode: Op = async (c, a) => {
  need(c, 'host', 'waiter', 'lead');
  const { ref, id, s } = await readSession(c, docId(a, 'sessionId'));
  if (!has(c, 'host')) needServe(c, s);
  if (s.state === 'closed') fail('visit_closed', 'This visit is closed.');
  const code = newCode();
  c.tx.update(ref, { code });
  c.audit(id);
  return { code };
};

const setWaiter: Op = async (c, a) => {
  need(c, 'host', 'lead');
  const waiterId = docId(a, 'waiterId');
  const { ref, id, s } = await readSession(c, docId(a, 'sessionId'));
  const waiter = await readWaiter(c, waiterId);
  if (s.state === 'closed') fail('visit_closed', 'This visit is closed.');
  c.tx.update(ref, { waiterId, waiterName: waiter.name });
  c.tx.update(c.col('tables').doc(s.tableId), { waiterId, waiterName: waiter.name });
  c.audit(id, { from: s.waiterId, to: waiterId });
  return { waiterId };
};

const moveVisit: Op = async (c, a) => {
  need(c, 'host', 'lead');
  const toId = docId(a, 'toTableId');
  const { ref, id, s } = await readSession(c, docId(a, 'sessionId'));
  if (s.state !== 'open') fail('not_open', 'Resume ordering before moving this party.');
  const fromRef = c.col('tables').doc(s.tableId);
  const toRef = c.col('tables').doc(toId);
  const [from, to] = await c.tx.getAll(fromRef, toRef);
  if (to.data()?.state !== 'available') fail('table_busy', 'Choose an empty table.');
  const [tickets, calls, tablets] = await Promise.all([
    c.tx.get(c.col('tickets').where('sessionId', '==', id).where('active', '==', true)),
    c.tx.get(c.col('requests').where('sessionId', '==', id).where('status', 'in', ['open', 'accepted'])),
    c.tx.get(ref.collection('guests').where('kind', '==', 'tablet')),
  ]);
  const tableLabel = to.data()!.label as string;
  const code = newCode();
  const live = Object.fromEntries([...Object.keys(EMPTY_TABLE), 'state'].map((k) => [k, from.data()![k]]));
  c.tx.update(toRef, live);
  c.tx.update(fromRef, { ...EMPTY_TABLE, state: 'cleaning' });
  c.tx.update(ref, { tableId: toId, tableLabel, code });
  c.tx.update(c.col('guestViews').doc(id), { tableLabel });
  tickets.forEach((t) => { c.tx.update(t.ref, { tableLabel }); });
  calls.forEach((r) => { c.tx.update(r.ref, { tableId: toId, tableLabel }); });
  tablets.forEach((g) => { c.tx.update(g.ref, { active: false }); });
  c.audit(id, { from: s.tableId, to: toId });
  return { code, tableLabel };
};

const markClean: Op = async (c, a) => {
  need(c, 'waiter', 'host', 'lead');
  const ref = c.col('tables').doc(docId(a, 'tableId'));
  if ((await c.tx.get(ref)).data()?.state !== 'cleaning') fail('not_cleaning', 'This table is not waiting for cleaning.');
  c.tx.update(ref, { state: 'available' });
  c.audit(null, { tableId: ref.id });
  return { state: 'available' };
};

const requestHelp: Op = async (c, a) => {
  const type = str(a, 'type') as CallType;
  const { id, s } = await readSession(c, docId(a, 'sessionId'));
  if (s.state === 'closed') fail('visit_closed', 'This visit is closed.');
  const who = await actor(c, id, s);
  const internal = type === 'change';
  if (internal ? who.kind !== 'staff' : !(GUEST_CALLS as readonly string[]).includes(type)) {
    fail('bad_input', 'Unknown request type.', 'invalid-argument');
  }
  const viewRef = c.col('guestViews').doc(id);
  if (!internal) {
    const existing = (await c.tx.get(viewRef)).data()!.calls[type];
    if (existing) return { requestId: existing.id, status: existing.status };
  }
  const ref = c.col('requests').doc();
  c.tx.create(ref, {
    sessionId: id, tableId: s.tableId, tableLabel: s.tableLabel, type, source: who.kind,
    detail: internal ? str(a, 'detail', LIMITS.noteLength) : '',
    status: 'open', ownerId: null, ownerName: '', openedAt: c.now, acceptedAt: null, resolvedAt: null,
  });
  // The lead's correction queue stays off guest screens.
  if (!internal) c.tx.update(viewRef, { [`calls.${type}`]: { id: ref.id, status: 'open' } });
  who.touch();
  c.audit(id, { type });
  return { requestId: ref.id, status: 'open' };
};

const resolveCall: Op = async (c, a) => {
  const to = str(a, 'to');
  if (to !== 'accepted' && to !== 'done') fail('bad_input', 'Unknown request state.', 'invalid-argument');
  const ref = c.col('requests').doc(docId(a, 'requestId'));
  const r = (await c.tx.get(ref)).data();
  if (!r) fail('bad_input', 'That request does not exist.', 'not-found');
  const { id, s } = await readSession(c, r.sessionId);
  if (r.type === 'change') need(c, 'lead');
  else if (!canServe(c, s)) needServe(c, s);
  if (r.status === 'done' || r.status === to) return { status: r.status };
  c.tx.update(ref, {
    status: to, ownerId: c.uid, ownerName: c.member!.name,
    acceptedAt: r.acceptedAt ?? c.now, resolvedAt: to === 'done' ? c.now : null,
  });
  if (r.type !== 'change') {
    c.tx.update(c.col('guestViews').doc(id), {
      [`calls.${r.type}`]: to === 'done' ? FieldValue.delete() : { id: ref.id, status: to },
    });
  }
  c.audit(id, { requestId: ref.id, to });
  return { status: to };
};

export const ops = {
  openVisit, joinVisit, askToSit, answerArrival, rotateCode, setWaiter, moveVisit, markClean, requestHelp, resolveCall,
};
