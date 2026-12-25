import { isOpenLine, sumLines, venueDay, type OrderLine } from './shared.js';
import {
  actor, docId, fail, has, int, need, needServe, readSession, str, type Ctx, type Op, type Session,
} from './context.js';
import { prepareClose } from './visits.js';

const requestBill: Op = async (c, a) => {
  const { ref, id, s } = await readSession(c, docId(a, 'sessionId'));
  const who = await actor(c, id, s, true);
  if (s.state === 'bill_requested' || s.state === 'at_cashier') return { state: s.state };
  if (s.state !== 'open') fail('visit_closed', 'This visit is closed.');
  c.tx.update(ref, { state: 'bill_requested', billRequestedAt: c.now });
  c.tx.update(c.col('guestViews').doc(id), { state: 'bill_requested' });
  c.tx.update(c.col('tables').doc(s.tableId), { state: 'bill_requested' });
  who.touch();
  c.audit(id, { by: who.kind });
  return { state: 'bill_requested', revision: s.revision };
};

const resumeVisit: Op = async (c, a) => {
  const { ref, id, s } = await readSession(c, docId(a, 'sessionId'));
  const who = await actor(c, id, s, true);
  if (s.state !== 'bill_requested') fail('stale', 'Ordering can only resume before checkout starts.');
  c.tx.update(ref, { state: 'open', billRequestedAt: null });
  c.tx.update(c.col('guestViews').doc(id), { state: 'open' });
  c.tx.update(c.col('tables').doc(s.tableId), { state: 'occupied' });
  who.touch();
  c.audit(id, { by: who.kind });
  return { state: 'open' };
};

const readOrders = async (c: Ctx, sessionId: string) =>
  (await c.tx.get(c.col('orders').where('sessionId', '==', sessionId))).docs.sort((x, y) => x.data().round - y.data().round);

const freezeBill: Op = async (c, a) => {
  need(c, 'cashier');
  const revision = int(a, 'revision', 1, 1_000_000);
  const { ref, id, s } = await readSession(c, docId(a, 'sessionId'));
  if (s.state === 'at_cashier') fail('claimed', 'Another cashier already has this bill.');
  if (s.state !== 'bill_requested') fail('stale', 'Pause ordering before freezing the bill.');
  if (s.revision !== revision) fail('stale', 'The bill changed. Review the new amount first.');
  const [orders, changes] = await Promise.all([
    readOrders(c, id),
    c.tx.get(c.col('requests').where('sessionId', '==', id).where('status', 'in', ['open', 'accepted'])),
  ]);
  const lines = orders.flatMap((o) => {
    const { round, source, placedAt } = o.data();
    return (o.data().lines as OrderLine[]).map((l) => ({
      orderId: o.id, round, source, placedAt, id: l.id, itemId: l.itemId, name: l.name, options: l.options,
      qty: l.qty, unit: l.unit, status: l.status, voidReason: l.voidReason ?? '',
    }));
  });
  const open = lines.filter((l) => isOpenLine(l.status)).length;
  if (open) fail('open_work', `${open} item(s) are not served or void yet.`);
  if (changes.docs.some((r) => r.data().type === 'change')) {
    fail('open_work', 'The lead still has a correction to resolve for this table.');
  }
  const amount = sumLines(lines);
  if (amount !== s.total) fail('mismatch', 'The items do not add up to the table total. Call the lead.', 'internal');
  if (amount === 0) fail('nothing_due', 'Nothing is due. Release the table instead.');

  const billRef = c.col('bills').doc(`${id}_${revision}`);
  const refText = `${id.slice(0, 6).toUpperCase()}-${revision}`;
  c.tx.create(billRef, {
    ref: refText, sessionId: id, tableLabel: s.tableLabel, revision, amount, lines, status: 'frozen',
    covers: s.covers, openedAt: s.openedAt, guestRounds: s.guestRounds, staffRounds: s.staffRounds,
    frozenAt: c.now, frozenBy: c.uid, cashierName: c.member!.name, externalRef: null, closedAt: null, closedDate: null, note: '',
  });
  c.tx.update(ref, { state: 'at_cashier', billId: billRef.id, claimedBy: c.uid, claimedName: c.member!.name });
  c.tx.update(c.col('guestViews').doc(id), { state: 'at_cashier', billRef: refText });
  c.tx.update(c.col('tables').doc(s.tableId), { state: 'at_cashier' });
  c.audit(id, { billId: billRef.id, amount });
  return { billId: billRef.id, ref: refText, amount, revision };
};

async function readFrozen(c: Ctx, sessionId: string, allowLead: boolean) {
  const session = await readSession(c, sessionId);
  const { s } = session;
  if (s.state !== 'at_cashier' || !s.billId) fail('stale', 'This bill is no longer at the cashier.');
  if (s.claimedBy !== c.uid && !(allowLead && has(c, 'lead'))) {
    fail('claimed', 'Another cashier has this bill.', 'permission-denied');
  }
  const billRef = c.col('bills').doc(s.billId);
  const bill = (await c.tx.get(billRef)).data()!;
  return { ...session, billRef, bill };
}

const withdrawBill: Op = async (c, a) => {
  need(c, 'cashier', 'lead');
  const reason = str(a, 'reason', 140);
  if (a.noSale !== true) fail('confirm_no_sale', 'Confirm that the register completed no sale.');
  const { ref, id, s, billRef } = await readFrozen(c, docId(a, 'sessionId'), true);
  const revision = s.revision + 1;
  c.tx.update(billRef, { status: 'withdrawn', note: reason });
  c.tx.update(ref, { state: 'bill_requested', billId: null, claimedBy: null, claimedName: '', revision });
  c.tx.update(c.col('guestViews').doc(id), { state: 'bill_requested', billRef: null, revision });
  c.tx.update(c.col('tables').doc(s.tableId), { state: 'bill_requested' });
  c.audit(id, { billId: billRef.id, reason });
  return { state: 'bill_requested', revision };
};

const holdBill: Op = async (c, a) => {
  need(c, 'cashier');
  const note = str(a, 'note', 140);
  const { id, billRef } = await readFrozen(c, docId(a, 'sessionId'), false);
  c.tx.update(billRef, { status: 'hold', note });
  c.audit(id, { billId: billRef.id, note });
  return { status: 'hold' };
};

const confirmExternalSale: Op = async (c, a) => {
  need(c, 'cashier');
  const externalRef = str(a, 'externalRef', 60).toUpperCase();
  const amount = int(a, 'amount', 1, 1_000_000_000);
  const revision = int(a, 'revision', 1, 1_000_000);
  const { id, s, billRef, bill } = await readFrozen(c, docId(a, 'sessionId'), false);
  if (bill.revision !== revision) fail('stale', 'This is not the current bill revision.');
  if (bill.amount !== amount) fail('wrong_amount', 'The register amount does not match the bill.');
  const refDoc = c.col('registerRefs').doc(encodeURIComponent(externalRef));
  if ((await c.tx.get(refDoc)).exists) fail('duplicate_ref', 'This register reference is already used on another bill.');
  const close = await prepareClose(c, id, s);
  const day = venueDay(c.now.toDate());
  close(day);
  c.tx.create(refDoc, { billId: billRef.id, at: c.now });
  c.tx.update(billRef, {
    status: 'settled', externalRef, closedAt: c.now, closedDate: day, closedBy: c.uid,
  });
  c.audit(id, { billId: billRef.id, amount, externalRef });
  return { state: 'closed', billId: billRef.id };
};

/** Ends a visit that owes nothing, for example a party that left before ordering. */
const releaseVisit: Op = async (c, a) => {
  const { id, s } = await readSession(c, docId(a, 'sessionId'));
  if (!has(c, 'host', 'cashier')) needServe(c, s as Session);
  if (s.state === 'closed') return { state: 'closed' };
  const orders = await readOrders(c, id);
  if (s.total !== 0 || orders.some((o) => (o.data().lines as OrderLine[]).some((l) => isOpenLine(l.status)))) {
    fail('open_work', 'This visit has charges. Settle or void them first.');
  }
  const close = await prepareClose(c, id, s);
  close(venueDay(c.now.toDate()));
  c.audit(id, { released: true });
  return { state: 'closed' };
};

const recordAdjustment: Op = async (c, a) => {
  need(c, 'cashier');
  const amount = int(a, 'amount', -1_000_000_000, 1_000_000_000);
  if (!amount) fail('bad_input', 'Enter an amount other than zero.', 'invalid-argument');
  const reason = str(a, 'reason', 140);
  const externalRef = str(a, 'externalRef', 60).toUpperCase();
  const billId = docId(a, 'billId');
  const bill = (await c.tx.get(c.col('bills').doc(billId))).data();
  if (bill?.status !== 'settled') fail('stale', 'Only a settled bill takes an adjustment.');
  const ref = c.col('adjustments').doc();
  c.tx.create(ref, {
    billId, billRef: bill.ref, amount, reason, externalRef, by: c.uid, byName: c.member!.name,
    at: c.now, date: venueDay(c.now.toDate()),
  });
  c.audit(bill.sessionId, { billId, amount, reason });
  return { adjustmentId: ref.id };
};

export const ops = {
  requestBill, resumeVisit, freezeBill, withdrawBill, holdBill, confirmExternalSale, releaseVisit, recordAdjustment,
};
