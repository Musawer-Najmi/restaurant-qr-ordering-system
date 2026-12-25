// Pilot acceptance tests from the design, run against the emulators through the public client SDK.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, test } from 'node:test';
import { deleteApp, initializeApp } from 'firebase/app';
import { connectAuthEmulator, getAuth, signInAnonymously, signInWithEmailAndPassword } from 'firebase/auth';
import {
  collection, connectFirestoreEmulator, doc, getDoc, getDocs, getFirestore, query, setDoc, where,
} from 'firebase/firestore';
import { connectFunctionsEmulator, getFunctions, httpsCallable } from 'firebase/functions';
import { PASSWORD, seed } from '../functions/seed.mjs';

const apps = [];
async function client(email) {
  const app = initializeApp({ projectId: 'demo-venue', apiKey: 'demo' }, randomUUID());
  apps.push(app);
  const auth = getAuth(app);
  connectAuthEmulator(auth, 'http://127.0.0.1:9099', { disableWarnings: true });
  const db = getFirestore(app);
  connectFirestoreEmulator(db, '127.0.0.1', 8080);
  const fns = getFunctions(app, 'europe-west1');
  connectFunctionsEmulator(fns, '127.0.0.1', 5001);
  if (email === 'guest') await signInAnonymously(auth);
  else if (email) await signInWithEmailAndPassword(auth, `${email}@venue.test`, PASSWORD);
  const fn = httpsCallable(fns, 'command');
  return {
    db,
    run: async (op, args = {}, id = randomUUID()) => (await fn({ op, id, args })).data,
    get: async (path) => (await getDoc(doc(db, `venues/main/${path}`))).data(),
    list: async (name, ...w) => (await getDocs(query(collection(db, `venues/main/${name}`), ...w))).docs.map((d) => ({ id: d.id, ...d.data() })),
  };
}
const reason = (r) => (e) => { assert.equal(e.details?.reason, r, `${e.code} ${e.message}`); return true; };
const denied = (e) => { assert.equal(e.code, 'permission-denied'); return true; };
const line = (itemId, qty, expectedUnit, options = {}, note = '') => ({ itemId, qty, expectedUnit, options, note });
const tea = (qty, unit = 4000) => line('tea', qty, unit, { sugar: 'none' });

let who;
before(async () => {
  await seed();
  const names = ['admin', 'host', 'lead', 'waiter', 'waiter2', 'kitchen', 'drinks', 'cashier', 'cashier2'];
  who = Object.fromEntries(await Promise.all(names.map(async (n) => [n, await client(n)])));
});
after(() => Promise.all(apps.map(deleteApp)));

const open = (tableId, waiterId = 'waiter') => who.host.run('openVisit', { tableId, covers: 3, waiterId });
async function seat(tableId, code) {
  const g = await client('guest');
  g.sid = (await g.run('joinVisit', { tableId, code })).sessionId;
  return g;
}
async function serveAll(sid) {
  for (const o of await who.waiter.list('orders', where('sessionId', '==', sid))) {
    for (const l of o.lines.filter((x) => x.status === 'queued')) {
      await who[l.station].run('advanceItem', { orderId: o.id, lineIds: [l.id], to: 'ready' });
      await who.waiter.run('advanceItem', { orderId: o.id, lineIds: [l.id], to: 'served' });
    }
  }
}
const setTeaPrice = async (price) => {
  const { id, ...item } = (await who.admin.list('catalog')).find((i) => i.id === 'tea');
  await who.admin.run('saveItem', { id, ...item, price });
  await who.admin.run('publishMenu');
};

test('03 G04 journey ends at 375 TRY, then the cashier closes it once', async () => {
  const { sessionId: sid, code } = await open('g04');
  const [a, b] = await Promise.all([seat('g04', code), seat('g04', code)]);
  await a.run('submitOrder', { sessionId: sid, lines: [tea(2)] });
  const second = await b.run('submitOrder', { sessionId: sid, lines: [line('toast', 1, 18000)] });
  assert.equal(second.total, 26000);
  assert.equal((await who.waiter.run('submitOrder', { sessionId: sid, lines: [line('water', 1, 2500)] })).total, 28500);

  await setTeaPrice(4500);
  await assert.rejects(a.run('submitOrder', { sessionId: sid, lines: [tea(2)] }), reason('review_cart'));
  assert.equal((await a.run('submitOrder', { sessionId: sid, lines: [tea(2, 4500)] })).total, 37500);
  await setTeaPrice(4000);

  const kitchen = await who.kitchen.list('tickets', where('station', 'in', ['kitchen']), where('active', '==', true));
  const drinks = await who.drinks.list('tickets', where('station', 'in', ['drinks']), where('active', '==', true));
  assert.deepEqual([kitchen.length, drinks.length], [1, 3]);
  const repeats = (list) => list.sort((x, y) => x.round - y.round).map((x) => x.repeat);
  assert.deepEqual([repeats(kitchen), repeats(drinks)], [[false], [false, true, true]]);
  assert.ok(!JSON.stringify(kitchen).includes('unit'), 'tickets carry no prices');

  await a.run('requestBill', { sessionId: sid });
  await assert.rejects(b.run('submitOrder', { sessionId: sid, lines: [tea(1)] }), reason('ordering_paused'));
  let s = await who.cashier.get(`sessions/${sid}`);
  await assert.rejects(who.cashier.run('freezeBill', { sessionId: sid, revision: s.revision }), reason('open_work'));
  await serveAll(sid);
  assert.equal((await who.waiter.get('tables/g04')).ready, 0);

  // 08: two cashiers race for the same bill.
  const race = await Promise.allSettled(['cashier', 'cashier2'].map((n) => who[n].run('freezeBill', { sessionId: sid, revision: s.revision })));
  assert.equal(race.filter((r) => r.status === 'fulfilled').length, 1);
  const [mine, other] = race[0].status === 'fulfilled' ? [who.cashier, who.cashier2] : [who.cashier2, who.cashier];
  const bill = race.find((r) => r.status === 'fulfilled').value;
  assert.equal(bill.amount, 37500);
  const sale = { sessionId: sid, revision: bill.revision, amount: 37500, externalRef: 'Z-100' };
  await assert.rejects(other.run('confirmExternalSale', sale), reason('claimed'));
  await assert.rejects(mine.run('confirmExternalSale', { ...sale, amount: 37000 }), reason('wrong_amount'));
  await assert.rejects(mine.run('confirmExternalSale', { ...sale, revision: 1 }), reason('stale'));
  await mine.run('holdBill', { sessionId: sid, note: 'register timeout' });
  await mine.run('confirmExternalSale', sale);
  await assert.rejects(mine.run('confirmExternalSale', sale), reason('stale'));
  assert.equal((await mine.get(`bills/${bill.billId}`)).status, 'settled');
  await mine.run('recordAdjustment', { billId: bill.billId, amount: -4500, reason: 'refund', externalRef: 'Z-101' });

  // 07: nothing survives into the next visit.
  await assert.rejects(a.get(`guestViews/${sid}`), denied);
  assert.equal((await who.host.get('tables/g04')).state, 'cleaning');
  await who.waiter.run('markClean', { tableId: 'g04' });
  const next = await open('g04');
  assert.notEqual(next.sessionId, sid);
  await assert.rejects(a.get(`guestViews/${next.sessionId}`), denied);
  if (code !== next.code) await assert.rejects(a.run('joinVisit', { tableId: 'g04', code }), reason('bad_code'));

  // 08: a used register reference is refused on another bill.
  await who.waiter.run('submitOrder', { sessionId: next.sessionId, lines: [line('water', 1, 2500)] });
  await serveAll(next.sessionId);
  await who.cashier.run('requestBill', { sessionId: next.sessionId });
  s = await who.cashier.get(`sessions/${next.sessionId}`);
  const bill2 = await who.cashier.run('freezeBill', { sessionId: next.sessionId, revision: s.revision });
  await assert.rejects(who.cashier.run('confirmExternalSale', {
    sessionId: next.sessionId, revision: bill2.revision, amount: 2500, externalRef: 'z-100',
  }), reason('duplicate_ref'));
  await assert.rejects(who.cashier.run('withdrawBill', { sessionId: next.sessionId, reason: 'x' }), reason('confirm_no_sale'));
  const back = await who.cashier.run('withdrawBill', { sessionId: next.sessionId, reason: 'guest wants tea', noSale: true });
  assert.equal(back.revision, bill2.revision + 1);
});

test('01 rules keep guests, stations and strangers out', async () => {
  const { sessionId: sid, code } = await open('d01');
  const g = await seat('d01', code);
  const stranger = await client('guest');
  const visitor = await client();
  assert.ok((await visitor.get('menu/current')).items.length > 5);
  assert.ok(!JSON.stringify(await visitor.get('menu/current')).includes('private-setup'));
  assert.equal((await g.get(`guestViews/${sid}`)).tableLabel, 'D01');
  await assert.rejects(stranger.get(`guestViews/${sid}`), denied);
  await assert.rejects(stranger.list(`guestViews/${sid}/rounds`), denied);
  for (const path of ['sessions', 'orders', 'tables', 'tickets', 'bills', 'members', 'catalog', 'requests', 'events', 'commands']) {
    await assert.rejects(g.list(path), denied, path);
  }
  await assert.rejects(who.kitchen.list('tickets', where('station', '==', 'drinks')), denied);
  for (const path of ['orders', 'bills', 'sessions']) await assert.rejects(who.kitchen.list(path), denied, path);
  await assert.rejects(who.admin.run('freezeBill', { sessionId: sid, revision: 1 }), reason('no_role'));
  await assert.rejects(g.run('openVisit', { tableId: 'd02', covers: 2 }), reason('no_role'));
  await assert.rejects(setDoc(doc(who.admin.db, `venues/main/sessions/${sid}`), { total: 0 }, { merge: true }), denied);
  await assert.rejects(setDoc(doc(g.db, 'venues/main/menu/current'), { items: [] }), denied);
});

test('04 parallel rounds both land once, and a retry is not a second order', async () => {
  const { sessionId: sid, code } = await open('d02');
  const [a, b] = await Promise.all([seat('d02', code), seat('d02', code)]);
  const id = randomUUID();
  const args = { sessionId: sid, lines: [tea(2)] };
  const [r1] = await Promise.all([a.run('submitOrder', args, id), b.run('submitOrder', args)]);
  assert.deepEqual(await a.run('submitOrder', args, id), r1);
  assert.deepEqual(await a.run('checkCommand', {}, id), { found: true, result: r1 });
  await assert.rejects(a.run('submitOrder', { sessionId: sid, lines: [tea(3)] }, id), reason('already_accepted'));
  assert.equal((await a.get(`guestViews/${sid}`)).total, 16000);

  const [order, bill] = await Promise.allSettled([a.run('submitOrder', args), b.run('requestBill', { sessionId: sid })]);
  assert.equal(bill.status, 'fulfilled');
  assert.equal((await a.get(`guestViews/${sid}`)).total, order.status === 'fulfilled' ? 24000 : 16000);
});

test('05 + 10 sold-out, private and malformed lines are refused', async () => {
  const { sessionId: sid, code } = await open('d03');
  const g = await seat('d03', code);
  const send = (...lines) => g.run('submitOrder', { sessionId: sid, lines });
  await who.drinks.run('setAvailability', { itemId: 'ayran', available: false });
  await assert.rejects(send(line('ayran', 1, 5000)), reason('review_cart'));
  await who.drinks.run('setAvailability', { itemId: 'ayran', available: true });
  await assert.rejects(who.drinks.run('setAvailability', { itemId: 'toast', available: false }), reason('no_role'));
  await assert.rejects(send(line('private-setup', 1, 50000)), reason('review_cart'));
  await assert.rejects(send(line('tea', 1, 4000)), reason('review_cart'), 'required option missing');
  await assert.rejects(send(tea(1, 1)), reason('review_cart'), 'tampered price');
  for (const qty of [0, -1, 1.5, 21]) await assert.rejects(send(tea(qty)), reason('bad_input'));
  assert.equal((await send(line('toast', 1, 22500, { extra: 'sucuk' }))).total, 22500);
  assert.equal((await send(line('ayran', 1, 5000))).total, 27500);
});

test('06 calls dedupe, exceptions block checkout, a void corrects every copy', async () => {
  const { sessionId: sid, code } = await open('d04');
  const g = await seat('d04', code);
  const [c1, c2] = [await g.run('requestHelp', { sessionId: sid, type: 'waiter' }), await g.run('requestHelp', { sessionId: sid, type: 'waiter' })];
  assert.equal(c1.requestId, c2.requestId);
  await assert.rejects(who.waiter2.run('resolveCall', { requestId: c1.requestId, to: 'accepted' }), reason('not_assigned'));
  await who.waiter.run('resolveCall', { requestId: c1.requestId, to: 'accepted' });
  assert.equal((await g.get(`guestViews/${sid}`)).calls.waiter.status, 'accepted');
  await who.waiter.run('resolveCall', { requestId: c1.requestId, to: 'done' });
  assert.notEqual((await g.run('requestHelp', { sessionId: sid, type: 'waiter' })).requestId, c1.requestId);

  const { orderId } = await g.run('submitOrder', { sessionId: sid, lines: [line('toast', 1, 18000, {}, 'secret note'), tea(1)] });
  const move = (n, lineId, to) => who[n].run('advanceItem', { orderId, lineIds: [lineId], to });
  await assert.rejects(move('drinks', 'l0', 'preparing'), reason('no_role'));
  await assert.rejects(move('waiter', 'l0', 'served'), reason('stale'));
  await move('kitchen', 'l0', 'preparing');
  await move('kitchen', 'l0', 'held');
  assert.equal((await who.waiter.get('tables/d04')).issues, 1);
  await assert.rejects(who.waiter.run('voidLine', { orderId, lineId: 'l0', reason: 'x' }), reason('no_role'));
  assert.equal((await who.lead.run('voidLine', { orderId, lineId: 'l0', reason: 'guest declined' })).total, 4000);
  await assert.rejects(who.lead.run('voidLine', { orderId, lineId: 'l0', reason: 'again' }), reason('stale'));
  const ticket = () => who.kitchen.get(`tickets/${orderId}_kitchen`);
  assert.equal((await ticket()).active, true, 'the kitchen has to confirm it stopped');
  await who.kitchen.run('ackVoid', { orderId, lineIds: ['l0'] });
  assert.equal((await ticket()).active, false);
  const rounds = await g.list(`guestViews/${sid}/rounds`);
  assert.equal(rounds[0].lines[0].status, 'void');
  assert.ok(!JSON.stringify(rounds).includes('secret note'), 'notes stay off guest screens');
  const table = await who.waiter.get('tables/d04');
  assert.deepEqual([table.total, table.issues, table.ready], [4000, 0, 0]);

  await who.waiter.run('requestHelp', { sessionId: sid, type: 'change', detail: 'wrong tea' });
  assert.equal((await g.get(`guestViews/${sid}`)).calls.change, undefined);
  await serveAll(sid);
  await g.run('requestBill', { sessionId: sid });
  const { revision } = await who.cashier.get(`sessions/${sid}`);
  await assert.rejects(who.cashier.run('freezeBill', { sessionId: sid, revision }), reason('open_work'));
});

test('07 a move keeps the visit, changes the code and resets the tablet', async () => {
  const { sessionId: sid, code } = await open('d05');
  const phone = await seat('d05', code);
  const tablet = await client('guest');
  await tablet.run('joinVisit', { tableId: 'd05', code, kind: 'tablet' });
  await phone.run('submitOrder', { sessionId: sid, lines: [tea(1)] });
  const { requestId } = await phone.run('requestHelp', { sessionId: sid, type: 'napkins' });
  await assert.rejects(who.waiter.run('moveVisit', { sessionId: sid, toTableId: 'd06' }), reason('no_role'));
  await who.host.run('moveVisit', { sessionId: sid, toTableId: 'd06' });
  const [from, to] = [await who.host.get('tables/d05'), await who.host.get('tables/d06')];
  assert.deepEqual([from.state, from.sessionId, to.sessionId, to.total], ['cleaning', null, sid, 4000]);
  assert.equal((await phone.get(`guestViews/${sid}`)).tableLabel, 'D06');
  await assert.rejects(tablet.get(`guestViews/${sid}`), denied);
  const [t] = await who.drinks.list('tickets', where('station', '==', 'drinks'), where('sessionId', '==', sid));
  assert.equal(t.tableLabel, 'D06');
  const call = (await who.waiter.list('requests')).find((r) => r.id === requestId);
  assert.deepEqual([call.tableId, call.tableLabel], ['d06', 'D06']);
});

test('code guessing is cut off, and an empty visit can be released', async () => {
  const { sessionId: sid, code } = await open('t01');
  const bad = await client('guest');
  const wrong = code === '000000' ? '000001' : '000000';
  for (let i = 0; i < 5; i++) await assert.rejects(bad.run('joinVisit', { tableId: 't01', code: wrong }), reason('bad_code'));
  await assert.rejects(bad.run('joinVisit', { tableId: 't01', code }), reason('too_many_tries'));
  await assert.rejects((await client('guest')).run('joinVisit', { tableId: 't02', code }), reason('bad_code'));
  await who.host.run('releaseVisit', { sessionId: sid });
  assert.equal((await who.host.get('tables/t01')).state, 'cleaning');
});

test('a walk-in asks from the phone and orders after staff let them in', async () => {
  const [g, friend, prank] = [await client('guest'), await client('guest'), await client('guest')];
  await assert.rejects(g.run('askToSit', { tableLabel: 'Z99', covers: 2 }), reason('bad_table'));
  await g.run('askToSit', { tableLabel: ' t04 ', covers: 2 });
  await assert.rejects(g.list('arrivals'), denied);
  const [ask] = (await who.host.list('arrivals')).filter((a) => a.tableLabel === 'T04');
  await assert.rejects(g.run('answerArrival', { guestId: ask.id, accept: true }), reason('no_role'));
  const { sessionId: sid } = await who.waiter.run('answerArrival', { guestId: ask.id, accept: true });
  await assert.rejects(who.host.run('answerArrival', { guestId: ask.id, accept: true, waiterId: 'waiter' }), reason('stale'));
  assert.equal((await g.get(`arrivals/${ask.id}`)).sessionId, sid);
  assert.equal((await g.run('submitOrder', { sessionId: sid, lines: [tea(1)] })).total, 4000);

  // A friend joins the same visit, and only that table's waiter can allow it.
  await friend.run('askToSit', { tableId: 't04', covers: 1 });
  const second = (await who.host.list('arrivals')).find((a) => a.status === 'waiting');
  await assert.rejects(who.waiter2.run('answerArrival', { guestId: second.id, accept: true }), reason('not_assigned'));
  assert.equal((await who.waiter.run('answerArrival', { guestId: second.id, accept: true })).sessionId, sid);
  assert.equal((await friend.get(`guestViews/${sid}`)).total, 4000);

  await prank.run('askToSit', { tableId: 't04', covers: 1 });
  const third = (await who.host.list('arrivals')).find((a) => a.status === 'waiting');
  await who.host.run('answerArrival', { guestId: third.id, accept: false });
  await assert.rejects(prank.get(`guestViews/${sid}`), denied);
  for (let i = 0; i < 4; i++) await prank.run('askToSit', { tableId: 't04', covers: 1 });
  await assert.rejects(prank.run('askToSit', { tableId: 't04', covers: 1 }), reason('slow_down'));
});

test('admin manages staff without leaving access behind', async () => {
  const id = randomUUID();
  const email = `new-${id}@venue.test`;
  const base = { name: 'Yeni', roles: ['waiter'], stations: [], active: true };
  await assert.rejects(who.lead.run('saveMember', { ...base, email, password: PASSWORD }), reason('no_role'));
  const { uid } = await who.admin.run('saveMember', { ...base, email, password: PASSWORD });
  const fresh = await client(`new-${id}`);
  assert.ok((await fresh.list('tables')).length);
  await who.admin.run('saveMember', { ...base, uid, active: false });
  await assert.rejects(fresh.list('tables'), denied);
  await assert.rejects(fresh.run('openVisit', { tableId: 't03', covers: 1 }), reason('no_role'));
  await assert.rejects(who.admin.run('saveMember', { ...base, uid: 'admin' }), reason('self_lockout'));
});
