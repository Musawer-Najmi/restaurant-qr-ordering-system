import { FieldValue } from 'firebase-admin/firestore';
import { LIMITS, priceItem, sumLines, type LineStatus, type MenuItem, type OrderInput, type OrderLine } from './shared.js';
import {
  actor, docId, fail, has, int, need, needServe, readSession, str,
  type Args, type Ctx, type Op, type Session,
} from './context.js';

type StoredLine = OrderLine & { sel: Record<string, string> };
type Order = { sessionId: string; round: number; lines: StoredLine[] };

const forStation = (lines: StoredLine[], station: string) =>
  lines.filter((l) => l.station === station).map((l) => ({
    id: l.id, name: l.name, options: l.options, qty: l.qty, status: l.status, note: l.note,
    voidAck: l.voidAck ?? true, voidReason: l.voidReason ?? '',
  }));

const forGuests = (lines: StoredLine[]) => lines.map((l) => ({
  id: l.id, itemId: l.itemId, name: l.name, options: l.options, sel: l.sel, qty: l.qty, unit: l.unit, status: l.status,
}));

const needsStation = (l: StoredLine) =>
  ['queued', 'preparing', 'held'].includes(l.status) || (l.status === 'void' && l.voidAck === false);

function readLines(a: Args): OrderInput[] {
  const raw = a.lines;
  if (!Array.isArray(raw) || !raw.length || raw.length > LIMITS.linesPerOrder) {
    fail('bad_input', `An order holds 1 to ${LIMITS.linesPerOrder} lines.`, 'invalid-argument');
  }
  return raw.map((l: Args) => {
    const line = l && typeof l === 'object' ? l : {};
    const sel = line.options && typeof line.options === 'object' ? line.options as Record<string, string> : {};
    return {
      itemId: docId(line, 'itemId'),
      qty: int(line, 'qty', 1, LIMITS.qtyPerLine),
      note: str(line, 'note', LIMITS.noteLength, true),
      expectedUnit: int(line, 'expectedUnit', 0, 100_000_000),
      options: sel,
    };
  });
}

const submitOrder: Op = async (c, a) => {
  const input = readLines(a);
  const { ref, id, s } = await readSession(c, docId(a, 'sessionId'));
  if (s.state === 'closed') fail('visit_closed', 'This visit is closed.');
  const who = await actor(c, id, s);
  if (s.state !== 'open') fail('ordering_paused', 'The bill was requested, so ordering is paused.');

  const [menuSnap, stockSnap] = await c.tx.getAll(c.col('menu').doc('current'), c.col('menu').doc('availability'));
  const menu = new Map((menuSnap.data()?.items as MenuItem[] ?? []).map((i) => [i.id, i]));
  const soldOut = stockSnap.data()?.unavailable ?? {};

  const problems: { index: number; reason: string; unit?: number }[] = [];
  const lines: StoredLine[] = input.map((l, index) => {
    const item = menu.get(l.itemId);
    const priced = item && priceItem(item, l.options);
    if (!item || soldOut[l.itemId]) problems.push({ index, reason: 'unavailable' });
    else if (!priced) problems.push({ index, reason: 'options_changed' });
    else if (priced.unit !== l.expectedUnit) problems.push({ index, reason: 'price_changed', unit: priced.unit });
    return {
      id: `l${index}`, itemId: l.itemId, name: item?.name ?? { en: '', tr: '' }, options: priced ? priced.options : [],
      sel: l.options, qty: l.qty, unit: priced ? priced.unit : 0, station: item?.station ?? '', status: 'queued', note: l.note,
    };
  });
  if (problems.length) {
    fail('review_cart', 'Some items changed. Review the order and send it again.', 'failed-precondition', { problems });
  }

  const added = sumLines(lines);
  const round = s.rounds + 1;
  const revision = s.revision + 1;
  const total = s.total + added;
  const orderRef = c.col('orders').doc();
  const byName = who.kind === 'staff' ? c.member!.name : '';
  c.tx.create(orderRef, { sessionId: id, round, source: who.kind, by: c.uid, byName, placedAt: c.now, lines });
  const stations = [...new Set(lines.map((l) => l.station))];
  for (const station of stations) {
    c.tx.create(c.col('tickets').doc(`${orderRef.id}_${station}`), {
      sessionId: id, orderId: orderRef.id, station, tableLabel: s.tableLabel, round, active: true,
      repeat: s.stations.includes(station),
      createdAt: c.now, readyAt: null, lines: forStation(lines, station),
    });
  }
  const viewRef = c.col('guestViews').doc(id);
  c.tx.create(viewRef.collection('rounds').doc(orderRef.id), {
    round, source: who.kind, placedAt: c.now, lines: forGuests(lines),
  });
  c.tx.update(viewRef, { total, revision });
  c.tx.update(ref, {
    total, revision, rounds: round, stations: FieldValue.arrayUnion(...stations), [who.kind === 'guest' ? 'guestRounds' : 'staffRounds']: FieldValue.increment(1),
  });
  c.tx.update(c.col('tables').doc(s.tableId), { total, lastOrderAt: c.now });
  who.touch({ orderIds: FieldValue.arrayUnion(orderRef.id) });
  c.audit(id, { orderId: orderRef.id, added });
  return { orderId: orderRef.id, round, added, total, revision };
};

/** Writes changed lines to the order, its tickets, the guest copy and the table badges. */
async function prepareLines(c: Ctx, orderId: string, order: Order, s: Session, next: StoredLine[]) {
  const tableRef = c.col('tables').doc(s.tableId);
  const table = (await c.tx.get(tableRef)).data()!;
  const count = (lines: StoredLine[], ...st: LineStatus[]) => lines.filter((l) => st.includes(l.status)).length;
  const ready = table.ready + count(next, 'ready') - count(order.lines, 'ready');
  const issues = table.issues + count(next, 'held', 'unavailable') - count(order.lines, 'held', 'unavailable');
  return (tableExtra: Record<string, unknown> = {}) => {
    c.tx.update(c.col('orders').doc(orderId), { lines: next });
    c.tx.update(c.col('guestViews').doc(order.sessionId).collection('rounds').doc(orderId), { lines: forGuests(next) });
    const changed = new Set(next.filter((l, i) => l !== order.lines[i]).map((l) => l.station));
    for (const station of changed) {
      const mine = next.filter((l) => l.station === station);
      const active = mine.some(needsStation);
      const wasActive = order.lines.some((l) => l.station === station && needsStation(l));
      c.tx.update(c.col('tickets').doc(`${orderId}_${station}`), {
        lines: forStation(next, station), active,
        ...(wasActive && !active && mine.some((l) => l.status === 'ready') ? { readyAt: c.now } : {}),
      });
    }
    // shortcut: readySince keeps the oldest wait after a partial pickup, store it per line if alerts feel early
    c.tx.update(tableRef, { ready, issues, readySince: ready ? table.readySince ?? c.now : null, ...tableExtra });
  };
}

async function readOrder(c: Ctx, a: Args) {
  const orderId = docId(a, 'orderId');
  const order = (await c.tx.get(c.col('orders').doc(orderId))).data() as Order | undefined;
  if (!order) fail('bad_input', 'That order does not exist.', 'not-found');
  const { ref, s } = await readSession(c, order.sessionId);
  if (s.state === 'closed') fail('visit_closed', 'This visit is closed.');
  return { orderId, order, ref, s };
}

function pick(order: Order, a: Args) {
  const ids = a.lineIds;
  if (!Array.isArray(ids) || !ids.length || ids.some((x) => !order.lines.some((l) => l.id === x))) {
    fail('bad_input', 'Choose lines from this order.', 'invalid-argument');
  }
  return (l: StoredLine) => ids.includes(l.id);
}

const STATION_MOVES: Partial<Record<LineStatus, LineStatus[]>> = {
  preparing: ['queued'],
  ready: ['queued', 'preparing'],
  held: ['queued', 'preparing'],
  unavailable: ['queued', 'preparing', 'held'],
};
const FLOOR_MOVES: Partial<Record<LineStatus, LineStatus[]>> = { served: ['ready'], queued: ['held'] };

function needStation(c: Ctx, lines: StoredLine[]) {
  need(c, 'station');
  if (lines.some((l) => !c.member!.stations.includes(l.station))) {
    fail('no_role', 'These items belong to another station.', 'permission-denied');
  }
}

const advanceItem: Op = async (c, a) => {
  const to = str(a, 'to') as LineStatus;
  const { orderId, order, s } = await readOrder(c, a);
  const chosen = pick(order, a);
  const from = STATION_MOVES[to] ?? FLOOR_MOVES[to];
  if (!from) fail('bad_input', 'Unknown item state.', 'invalid-argument');
  const lines = order.lines.filter(chosen);
  if (STATION_MOVES[to]) needStation(c, lines);
  else needServe(c, s);
  if (lines.some((l) => !from.includes(l.status))) {
    fail('stale', 'This item already changed. Check its current state.');
  }
  const next = order.lines.map((l) => (chosen(l) ? { ...l, status: to } : l));
  const write = await prepareLines(c, orderId, order, s, next);
  write();
  if (to === 'unavailable') {
    c.tx.set(c.col('menu').doc('availability'), {
      unavailable: Object.fromEntries(lines.map((l) => [l.itemId, true])),
    }, { merge: true });
  }
  c.audit(order.sessionId, { orderId, lineIds: a.lineIds, to });
  return { status: to };
};

const voidLine: Op = async (c, a) => {
  need(c, 'lead');
  const reason = str(a, 'reason', LIMITS.noteLength);
  const lineId = docId(a, 'lineId');
  const { orderId, order, ref, s } = await readOrder(c, a);
  if (s.state === 'at_cashier') fail('bill_frozen', 'Withdraw the bill from the cashier before voiding an item.');
  const line = order.lines.find((l) => l.id === lineId);
  if (!line) fail('bad_input', 'Choose a line from this order.', 'invalid-argument');
  if (line.status === 'void') fail('stale', 'This item is already void.');
  const next = order.lines.map((l) => (l === line
    ? { ...l, status: 'void' as const, voidReason: reason, voidAck: !['preparing', 'held'].includes(l.status) } : l));
  const write = await prepareLines(c, orderId, order, s, next);
  const amount = line.qty * line.unit;
  const total = s.total - amount;
  const revision = s.revision + 1;
  write({ total });
  c.tx.update(ref, { total, revision });
  c.tx.update(c.col('guestViews').doc(order.sessionId), { total, revision });
  c.audit(order.sessionId, { orderId, lineId, amount, reason, was: line.status });
  return { total, revision };
};

const ackVoid: Op = async (c, a) => {
  const { orderId, order, s } = await readOrder(c, a);
  const chosen = pick(order, a);
  needStation(c, order.lines.filter(chosen));
  const next = order.lines.map((l) => (chosen(l) && l.voidAck === false ? { ...l, voidAck: true } : l));
  const write = await prepareLines(c, orderId, order, s, next);
  write();
  c.audit(order.sessionId, { orderId, lineIds: a.lineIds });
  return { ok: true };
};

const setAvailability: Op = async (c, a) => {
  need(c, 'station', 'lead', 'admin');
  const itemId = docId(a, 'itemId');
  if (typeof a.available !== 'boolean') fail('bad_input', 'Choose available or sold out.', 'invalid-argument');
  const items = (await c.tx.get(c.col('menu').doc('current'))).data()?.items as MenuItem[] ?? [];
  const item = items.find((i) => i.id === itemId);
  if (!item) fail('bad_input', 'That item is not on the published menu.', 'not-found');
  if (!has(c, 'lead', 'admin') && !c.member!.stations.includes(item.station)) {
    fail('no_role', 'This item belongs to another station.', 'permission-denied');
  }
  c.tx.set(c.col('menu').doc('availability'), {
    unavailable: { [itemId]: a.available ? FieldValue.delete() : true },
  }, { merge: true });
  c.audit(null, { itemId, available: a.available });
  return { available: a.available };
};

export const ops = { submitOrder, advanceItem, voidLine, ackVoid, setAvailability };
