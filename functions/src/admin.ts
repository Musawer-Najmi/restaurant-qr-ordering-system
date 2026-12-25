import { getAuth } from 'firebase-admin/auth';
import type { DocumentReference } from 'firebase-admin/firestore';
import { ROLES, type CatalogItem, type Option, type Role, type Text } from './shared.js';
import { docId, fail, int, need, str, type Args, type Ctx, type Op } from './context.js';
import { EMPTY_TABLE } from './visits.js';

const obj = (v: unknown): Args => (v && typeof v === 'object' ? v as Args : {});
const text = (a: Args, key: string, max: number, optional = false): Text => {
  const t = obj(a[key]);
  return { en: str(t, 'en', max, optional), tr: str(t, 'tr', max, optional) };
};
const list = (v: unknown, max: number): Args[] => {
  if (v === undefined) return [];
  if (!Array.isArray(v) || v.length > max) fail('bad_input', `Use at most ${max} entries.`, 'invalid-argument');
  return v.map(obj);
};

async function stations(c: Ctx): Promise<string[]> {
  return (await c.tx.get(c.col('config').doc('venue'))).data()?.stations ?? [];
}

const saveItem: Op = async (c, a) => {
  need(c, 'admin');
  const ref = a.id ? c.col('catalog').doc(docId(a, 'id')) : c.col('catalog').doc();
  const station = str(a, 'station', 40);
  if (!(await stations(c)).includes(station)) fail('bad_input', 'Choose one of the venue stations.', 'invalid-argument');
  const options: Option[] = list(a.options, 10).map((o, i) => ({
    id: o.id ? docId(o, 'id') : `o${i}`,
    name: text(o, 'name', 60),
    required: o.required === true,
    choices: list(o.choices, 20).map((ch, j) => ({
      id: ch.id ? docId(ch, 'id') : `c${j}`, name: text(ch, 'name', 60), delta: int(ch, 'delta', 0, 10_000_000),
    })),
  }));
  if (options.some((o) => !o.choices.length)) fail('bad_input', 'Every option needs a choice.', 'invalid-argument');
  for (const ids of [options.map((o) => o.id), ...options.map((o) => o.choices.map((x) => x.id))]) {
    if (new Set(ids).size !== ids.length) fail('bad_input', 'Option ids must be unique.', 'invalid-argument');
  }
  const photo = str(a, 'photo', 200, true);
  if (photo && !/^\/photos\/[\w./-]+$/.test(photo)) fail('bad_input', 'Photos live under /photos/.', 'invalid-argument');
  const item: CatalogItem = {
    id: ref.id, station, options, photo,
    category: text(a, 'category', 40), name: text(a, 'name', 80),
    desc: text(a, 'desc', 400, true), allergens: text(a, 'allergens', 200, true), portion: text(a, 'portion', 60, true),
    price: int(a, 'price', 1, 100_000_000), sort: int(a, 'sort', 0, 100_000), internal: a.internal === true,
  };
  for (const key of ['desc', 'allergens', 'portion'] as const) {
    if (!item[key].en !== !item[key].tr) fail('bad_input', `Fill "${key}" in both languages or leave both empty.`, 'invalid-argument');
  }
  c.tx.set(ref, item);
  c.audit(null, { itemId: ref.id, price: item.price });
  return { itemId: ref.id };
};

const deleteItem: Op = async (c, a) => {
  need(c, 'admin');
  const itemId = docId(a, 'itemId');
  c.tx.delete(c.col('catalog').doc(itemId));
  c.audit(null, { itemId });
  return { itemId };
};

/** Copies the reviewed catalog to the one public menu document. */
const publishMenu: Op = async (c) => {
  need(c, 'admin');
  const [catalog, current, known] = await Promise.all([
    c.tx.get(c.col('catalog')), c.tx.get(c.col('menu').doc('current')), stations(c),
  ]);
  const items = catalog.docs.map((d) => d.data() as CatalogItem).filter((i) => !i.internal)
    .map(({ internal: _internal, ...item }) => item).sort((x, y) => x.sort - y.sort);
  const stray = items.find((i) => !known.includes(i.station));
  if (stray) fail('bad_station', `${stray.name.en} uses a station that no longer exists.`);
  if (!items.length) fail('empty_menu', 'Add at least one item before publishing.');
  const version = (current.data()?.version ?? 0) + 1;
  // shortcut: one document caps the menu at 1 MiB (roughly 800 items), split by category beyond that
  c.tx.set(c.col('menu').doc('current'), { version, publishedAt: c.now, items });
  c.audit(null, { version, count: items.length });
  return { version, count: items.length };
};

const saveTable: Op = async (c, a) => {
  need(c, 'admin');
  const ref = a.id ? c.col('tables').doc(docId(a, 'id')) : c.col('tables').doc();
  const setup = {
    label: str(a, 'label', 8).toUpperCase(), section: str(a, 'section', 40), type: a.type === 'game' ? 'game' : 'dining',
  };
  const [existing, same] = await Promise.all([
    c.tx.get(ref), c.tx.get(c.col('tables').where('label', '==', setup.label)),
  ]);
  if (same.docs.some((d) => d.id !== ref.id)) fail('duplicate_label', `Table ${setup.label} already exists.`);
  if (!existing.exists) c.tx.create(ref, { ...EMPTY_TABLE, state: 'available', ...setup });
  else {
    if (existing.data()!.sessionId && existing.data()!.label !== setup.label) {
      fail('table_busy', 'Rename this table after the current visit closes.');
    }
    c.tx.update(ref, setup);
  }
  c.audit(null, { tableId: ref.id });
  return { tableId: ref.id };
};

const deleteTable: Op = async (c, a) => {
  need(c, 'admin');
  const ref = c.col('tables').doc(docId(a, 'tableId'));
  const t = (await c.tx.get(ref)).data();
  if (t && t.state !== 'available') fail('table_busy', 'Only an available table can be removed.');
  c.tx.delete(ref);
  c.audit(null, { tableId: ref.id });
  return { tableId: ref.id };
};

const saveStations: Op = async (c, a) => {
  need(c, 'admin');
  if (!Array.isArray(a.stations)) fail('bad_input', 'Send a list of stations.', 'invalid-argument');
  const next = [...new Set(a.stations.map((s) => str({ s }, 's', 40).toLowerCase()))];
  // Ticket ids and queries use the station name, so keep it simple.
  if (!next.length || next.length > 10 || next.some((s) => !/^[a-z0-9 -]+$/.test(s))) {
    fail('bad_input', 'Use 1 to 10 station names made of plain letters and digits.', 'invalid-argument');
  }
  const catalog = await c.tx.get(c.col('catalog'));
  const orphan = catalog.docs.find((d) => !next.includes(d.data().station));
  if (orphan) fail('station_used', `${orphan.data().name.en} still uses "${orphan.data().station}".`);
  c.tx.set(c.col('config').doc('venue'), { stations: next }, { merge: true });
  c.audit(null, { stations: next });
  return { stations: next };
};

const readMember = (a: Args) => {
  const roles = Array.isArray(a.roles) ? ROLES.filter((r) => (a.roles as Role[]).includes(r)) : [];
  if (!roles.length) fail('bad_input', 'Choose at least one role.', 'invalid-argument');
  const given = Array.isArray(a.stations) ? a.stations.filter((s): s is string => typeof s === 'string') : [];
  if (roles.includes('station') && !given.length) fail('bad_input', 'Choose the stations for this person.', 'invalid-argument');
  return { name: str(a, 'name', 60), active: a.active !== false, roles, stations: roles.includes('station') ? given : [] };
};

/** Creates or updates the sign-in account. Returns its uid. */
export async function syncAccount(venue: DocumentReference, caller: string, a: Args): Promise<string> {
  const me = (await venue.collection('members').doc(caller).get()).data();
  if (!me?.active || !me.roles.includes('admin')) {
    fail('no_role', 'Your account does not have access to this action.', 'permission-denied');
  }
  const member = readMember(a);
  const password = a.password ? str(a, 'password', 100) : '';
  if (password && password.length < 10) fail('bad_input', 'Use a password of at least 10 characters.', 'invalid-argument');
  const auth = getAuth();
  if (!a.uid) {
    if (!password) fail('bad_input', 'Set a first password.', 'invalid-argument');
    try {
      return (await auth.createUser({ email: str(a, 'email', 120), password, displayName: member.name })).uid;
    } catch (e) {
      const code = (e as { code?: string }).code;
      if (code === 'auth/email-already-exists') {
        const { uid } = await auth.getUserByEmail(str(a, 'email', 120));
        if ((await venue.collection('members').doc(uid).get()).exists) {
          fail('email_used', 'An account with this email already exists.', 'already-exists');
        }
        // Left over from a failed save or a self-made account: take it over with the new password.
        await auth.updateUser(uid, { password, displayName: member.name, disabled: false });
        await auth.revokeRefreshTokens(uid);
        return uid;
      }
      if (code === 'auth/invalid-email') fail('bad_input', 'Check the email address.', 'invalid-argument');
      throw e;
    }
  }
  const uid = docId(a, 'uid');
  if (uid === caller && !(member.active && member.roles.includes('admin'))) {
    fail('self_lockout', 'Another admin has to remove your own admin access.');
  }
  if (!(await venue.collection('members').doc(uid).get()).exists) fail('bad_input', 'That person does not exist.', 'not-found');
  await auth.updateUser(uid, { displayName: member.name, disabled: !member.active, ...(password ? { password } : {}) });
  if (!member.active || password) await auth.revokeRefreshTokens(uid);
  return uid;
}

const saveMember: Op = async (c, a) => {
  need(c, 'admin');
  const member = readMember(a);
  c.tx.set(c.col('members').doc(c.memberUid), { ...member, ...(a.email ? { email: str(a, 'email', 120) } : {}) }, { merge: true });
  c.audit(null, { uid: c.memberUid, roles: member.roles, active: member.active });
  return { uid: c.memberUid };
};

export const ops = { saveItem, deleteItem, publishMenu, saveTable, deleteTable, saveStations, saveMember };
