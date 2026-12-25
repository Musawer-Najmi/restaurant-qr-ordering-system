import { collection, getDocs, query, Timestamp, where, type QueryConstraint } from 'firebase/firestore';
import { useEffect, useState } from 'react';
import { ROLES, venueDay, VENUE, type CatalogItem, type MenuItem, type Option } from '../../functions/src/shared';
import { db } from '../firebase';
import {
  duration, money, parseMoney, useDoc, useList, useMenu, type BillDoc, type MemberDoc, type RequestDoc, type TableDoc, type TicketDoc,
} from '../lib';
import { Dialog } from '../ui';
import { ClosedBills } from './Cashier';
import { Qr, useCommand } from './common';

const TABS = ['Today', 'Bills', 'Menu', 'Tables', 'Staff', 'Stations'] as const;

export function Admin({ me }: { me: MemberDoc }) {
  const [tab, setTab] = useState<(typeof TABS)[number]>('Today');
  const stations = useDoc<{ stations: string[] }>('config/venue').data?.stations ?? [];
  return (
    <>
      <div className="tabs no-print" role="group" aria-label="Admin sections">{TABS.map((t) => <button key={t} aria-pressed={tab === t} onClick={() => setTab(t)}>{t}</button>)}</div>
      {tab === 'Today' && <Report />}
      {tab === 'Bills' && <ClosedBills />}
      {tab === 'Menu' && <Menu stations={stations} />}
      {tab === 'Tables' && <Tables />}
      {tab === 'Staff' && <People me={me} stations={stations} />}
      {tab === 'Stations' && <Stations key={stations.join()} stations={stations} />}
    </>
  );
}

const read = async <T,>(name: string, ...c: QueryConstraint[]) =>
  (await getDocs(query(collection(db, `${VENUE}/${name}`), ...c))).docs.map((d) => ({ id: d.id, ...d.data() }) as T);

function spread(minutes: number[]) {
  if (!minutes.length) return 'No data yet';
  const s = minutes.toSorted((a, b) => a - b);
  const at = (p: number) => duration(Math.round(s[Math.min(s.length - 1, Math.ceil(p * s.length) - 1)]));
  return `${at(0.5)} typical, ${at(0.9)} at the slow end (${s.length} measured)`;
}

type Figures = { day: string; bills: BillDoc[]; tickets: TicketDoc[]; requests: RequestDoc[]; busy: number };

function Report() {
  const [day, setDay] = useState(() => venueDay(new Date()));
  const [loaded, setData] = useState<Figures | null>(null);
  // A slow answer for a day that is no longer chosen must not show under the new date.
  const data = loaded?.day === day ? loaded : null;
  const [state, setState] = useState<'idle' | 'loading' | 'failed'>('idle');
  // Read once per day chosen, because a live report would re-read a whole day on every change.
  const load = async () => {
    setState('loading');
    const from = new Date(`${day}T00:00:00+03:00`);
    const span = (f: string) => [where(f, '>=', Timestamp.fromDate(from)), where(f, '<', Timestamp.fromMillis(from.getTime() + 86_400_000))];
    try {
      const [bills, tickets, requests, tables] = await Promise.all([
        read<BillDoc>('bills', where('closedDate', '==', day), where('status', '==', 'settled')),
        read<TicketDoc>('tickets', ...span('createdAt')),
        read<RequestDoc>('requests', ...span('openedAt')),
        read<TableDoc>('tables'),
      ]);
      setData({ day, bills, tickets, requests, busy: tables.filter((t) => t.sessionId).length });
      setState('idle');
    } catch { setState('failed'); }
  };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { void load(); }, [day]);
  const gap = (a: Timestamp, b: Timestamp) => (b.toMillis() - a.toMillis()) / 60_000;
  const sum = (f: (b: BillDoc) => number) => (data?.bills ?? []).reduce((n, b) => n + f(b), 0);
  const top = new Map<string, number>();
  data?.bills.forEach((b) => b.lines.forEach((l) => { if (l.status !== 'void') top.set(l.name.en, (top.get(l.name.en) ?? 0) + l.qty); }));
  const voids = data?.bills.flatMap((b) => b.lines.filter((l) => l.status === 'void')) ?? [];
  const revenue = sum((b) => b.amount);
  const unanswered = data?.requests.filter((r) => !r.acceptedAt).length ?? 0;
  return (
    <section>
      <div className="toolbar">
        <label>Day <input type="date" value={day} onChange={(e) => { if (e.target.value) setDay(e.target.value); }} /></label>
        <button disabled={state === 'loading'} onClick={load}>{state === 'loading' ? 'Loading' : 'Refresh'}</button>
      </div>
      {state === 'failed' && <p className="notice bad" role="alert">The report did not load. Check the connection and try again.</p>}
      {data && (
        <dl className="report">
          <div><dt>Closed bills</dt><dd>{data.bills.length} for {money(revenue)}</dd></div>
          <div><dt>Average bill</dt><dd>{data.bills.length ? money(Math.round(revenue / data.bills.length)) : 'No bills yet'}</dd></div>
          <div><dt>Guests served</dt><dd>{sum((b) => b.covers)}</dd></div>
          <div><dt>Tables in use now</dt><dd>{data.busy}</dd></div>
          <div><dt>Rounds by guests</dt><dd>{sum((b) => b.guestRounds)}</dd></div>
          <div><dt>Rounds by staff</dt><dd>{sum((b) => b.staffRounds)}</dd></div>
          <div><dt>Voids</dt><dd>{voids.length ? `${voids.length} for ${money(voids.reduce((n, l) => n + l.qty * l.unit, 0))}` : 'None'}</dd></div>
          <div><dt>Order to ready</dt><dd>{spread(data.tickets.filter((t) => t.readyAt).map((t) => gap(t.createdAt, t.readyAt!)))}</dd></div>
          <div><dt>Call to answer</dt><dd>{spread(data.requests.filter((r) => r.acceptedAt).map((r) => gap(r.openedAt, r.acceptedAt!)))}{unanswered > 0 && `, ${unanswered} never answered`}</dd></div>
          <div><dt>Most ordered</dt><dd>{[...top].toSorted((a, b) => b[1] - a[1]).slice(0, 5).map(([n, q]) => `${n} ${q}`).join(', ') || 'No items yet'}</dd></div>
        </dl>
      )}
    </section>
  );
}

const blank = { en: '', tr: '' };
const newItem = (stations: string[], sort: number): CatalogItem => ({
  id: '', category: blank, name: blank, desc: blank, allergens: blank, portion: blank, price: 0, station: stations[0] ?? '', options: [], photo: '', sort, internal: false,
});
const sortKeys = (v: unknown): unknown => (Array.isArray(v) ? v.map(sortKeys) : v && typeof v === 'object'
  ? Object.fromEntries(Object.entries(v).toSorted(([a], [b]) => a.localeCompare(b)).map(([k, x]) => [k, sortKeys(x)])) : v);

function Menu({ stations }: { stations: string[] }) {
  const catalog = useList<CatalogItem>('catalog', '').data?.toSorted((a, b) => a.sort - b.sort);
  const { items, soldOut } = useMenu();
  const [edit, setEdit] = useState<CatalogItem | null>(null);
  const cmd = useCommand();
  if (!catalog) return <p className="empty">Loading</p>;
  const publicCopy = catalog.filter((i) => !i.internal).map(({ internal: _internal, ...i }) => i as MenuItem);
  const dirty = JSON.stringify(sortKeys(publicCopy)) !== JSON.stringify(sortKeys(items ?? []));
  return (
    <section>
      {cmd.note}
      <div className="toolbar">
        <button onClick={() => setEdit(newItem(stations, (catalog.at(-1)?.sort ?? 0) + 1))}>New item</button>
        <span className="muted grow">{dirty ? 'Your edits are not on the guest menu yet.' : 'Guests see the latest version.'}</span>
        <button className="primary" disabled={!dirty || cmd.busy} onClick={() => cmd.send('publishMenu')}>Publish menu</button>
      </div>
      <div className="scroll"><table>
        <thead><tr><th>Item</th><th>Türkçe</th><th>Category</th><th>Station</th><th className="num">Price</th><th>Sale</th></tr></thead>
        <tbody>{catalog.map((i) => (
          <tr key={i.id}>
            <td><button className="quiet" onClick={() => setEdit(i)}>{i.name.en}</button></td><td data-l="Türkçe">{i.name.tr}</td><td data-l="Category">{i.category.en}</td><td data-l="Station">{i.station}</td><td data-l="Price" className="price">{money(i.price)}</td>
            <td data-l="Sale">{i.internal ? 'Hidden from guests' : items?.some((x) => x.id === i.id) ? (
              <button disabled={cmd.busy} onClick={() => cmd.send('setAvailability', { itemId: i.id, available: !!soldOut[i.id] })}>{soldOut[i.id] ? 'Put back on sale' : 'Mark sold out'}</button>
            ) : 'Not published'}</td>
          </tr>
        ))}</tbody>
      </table></div>
      {edit && <ItemForm item={edit} stations={stations} onClose={() => setEdit(null)} />}
    </section>
  );
}

/** Keeps typed text while a price is half finished. */
function PriceInput({ value, onChange, required = false }: { value: number; onChange: (n: number) => void; required?: boolean }) {
  const [text, setText] = useState(value || !required ? (value / 100).toFixed(2) : '');
  return <input inputMode="decimal" required pattern="\s*\d{1,6}([.,]\d{1,2})?\s*" title="For example 40.00" value={text}
    onChange={(e) => { setText(e.target.value); onChange(parseMoney(e.target.value) ?? 0); }} />;
}

function ItemForm({ item, stations, onClose }: { item: CatalogItem; stations: string[]; onClose: () => void }) {
  const [d, set] = useState(item);
  const cmd = useCommand();
  const pair = (key: 'category' | 'name' | 'desc' | 'allergens' | 'portion', label: string, required = false) => (
    <div className="pair">
      {(['en', 'tr'] as const).map((l) => (
        <label key={l} className="field">{label}, {l === 'en' ? 'English' : 'Türkçe'}
          <input lang={l} required={required} value={d[key][l]} onChange={(e) => set({ ...d, [key]: { ...d[key], [l]: e.target.value } })} />
        </label>
      ))}
    </div>
  );
  const setOption = (i: number, o: Option | null) => set({ ...d, options: o ? d.options.map((x, j) => (j === i ? o : x)) : d.options.filter((_, j) => j !== i) });
  const freeId = (used: string[], prefix: string) => { let n = used.length; while (used.includes(`${prefix}${n}`)) n++; return `${prefix}${n}`; };
  return (
    <Dialog wide title={item.id ? `Edit ${item.name.en}` : 'New item'} onClose={onClose}>
      <form onSubmit={async (e) => { e.preventDefault(); if (await cmd.send('saveItem', d)) onClose(); }}>
        {pair('name', 'Name', true)}{pair('category', 'Category', true)}{pair('desc', 'Description')}{pair('portion', 'Portion')}{pair('allergens', 'Allergens, checked by the kitchen')}
        <div className="row wrap">
          <label className="field">Price in TRY<PriceInput required value={d.price} onChange={(price) => set({ ...d, price })} /></label>
          <label className="field">Station<select required value={d.station} onChange={(e) => set({ ...d, station: e.target.value })}>{stations.map((s) => <option key={s}>{s}</option>)}</select></label>
          <label className="field">Position<input type="number" min={0} required value={d.sort} onChange={(e) => set({ ...d, sort: Number(e.target.value) })} /></label>
          <label className="field grow">Photo path<input value={d.photo} placeholder="/photos/tea.webp" onChange={(e) => set({ ...d, photo: e.target.value })} /></label>
        </div>
        {d.options.map((o, i) => (
          <fieldset key={o.id}>
            <legend>Option</legend>
            <div className="pair">
              {(['en', 'tr'] as const).map((l) => <label key={l} className="field">Option name, {l === 'en' ? 'English' : 'Türkçe'}<input required value={o.name[l]} onChange={(e) => setOption(i, { ...o, name: { ...o.name, [l]: e.target.value } })} /></label>)}
            </div>
            <label className="choice"><input type="checkbox" checked={o.required} onChange={(e) => setOption(i, { ...o, required: e.target.checked })} /><span>Guest has to choose one</span></label>
            {o.choices.map((c, j) => {
              const setChoice = (n: typeof c | null) => setOption(i, { ...o, choices: n ? o.choices.map((x, k) => (k === j ? n : x)) : o.choices.filter((_, k) => k !== j) });
              return (
                <div key={c.id} className="row wrap end">
                  {(['en', 'tr'] as const).map((l) => <label key={l} className="field grow">Choice, {l === 'en' ? 'English' : 'Türkçe'}<input required value={c.name[l]} onChange={(e) => setChoice({ ...c, name: { ...c.name, [l]: e.target.value } })} /></label>)}
                  <label className="field short">Adds TRY<PriceInput value={c.delta} onChange={(delta) => setChoice({ ...c, delta })} /></label>
                  <button type="button" className="quiet" onClick={() => setChoice(null)}>Remove</button>
                </div>
              );
            })}
            <div className="row">
              <button type="button" onClick={() => setOption(i, { ...o, choices: [...o.choices, { id: freeId(o.choices.map((c) => c.id), 'c'), name: blank, delta: 0 }] })}>Add choice</button>
              <button type="button" className="quiet" onClick={() => setOption(i, null)}>Remove option</button>
            </div>
          </fieldset>
        ))}
        <button type="button" onClick={() => set({ ...d, options: [...d.options, { id: freeId(d.options.map((o) => o.id), 'o'), name: blank, required: false, choices: [{ id: 'c0', name: blank, delta: 0 }] }] })}>Add option</button>
        <label className="choice"><input type="checkbox" checked={d.internal} onChange={(e) => set({ ...d, internal: e.target.checked })} /><span>Keep hidden from guests. Hidden items cannot be ordered.</span></label>
        {cmd.note}
        <div className="row">
          <button className="primary grow" disabled={cmd.busy}>Save item</button>
          {item.id && <button type="button" className="danger" disabled={cmd.busy} onClick={async () => {
            if (confirm(`Delete ${item.name.en}? Past bills keep their copy.`) && await cmd.send('deleteItem', { itemId: item.id })) onClose();
          }}>Delete item</button>}
        </div>
      </form>
    </Dialog>
  );
}

function Tables() {
  const tables = useList<TableDoc>('tables', '').data?.toSorted((a, b) => a.label.localeCompare(b.label, 'tr', { numeric: true }));
  const [edit, setEdit] = useState<Partial<TableDoc> | null>(null);
  const cmd = useCommand();
  const link = (t: TableDoc) => `${location.origin}/t/${t.id}`;
  return (
    <section>
      <div className="toolbar no-print">
        <button onClick={() => setEdit({ type: 'dining' })}>New table</button>
        <span className="muted grow">Scan a printed code in place before you open.</span>
        <button className="primary" disabled={!tables?.length} onClick={() => print()}>Print all codes</button>
      </div>
      {tables && !tables.length && <p className="empty">No tables yet. Add the first one to get its code.</p>}
      <div className="codes">
        {tables?.map((t) => (
          <figure key={t.id}>
            <Qr url={link(t)} label={`Code for table ${t.label}`} />
            <figcaption><strong>{t.label}</strong><span>Menü / Menu</span></figcaption>
            <button className="quiet no-print" onClick={() => setEdit(t)}>Edit {t.label}</button>
            <a className="no-print" href={link(t)} target="_blank" rel="noreferrer">Open link</a>
          </figure>
        ))}
      </div>
      {edit && (
        <Dialog title={edit.id ? `Edit ${edit.label}` : 'New table'} onClose={() => setEdit(null)}>
          <form onSubmit={async (e) => {
            e.preventDefault();
            const f = Object.fromEntries(new FormData(e.currentTarget));
            if (await cmd.send('saveTable', { ...f, ...(edit.id ? { id: edit.id } : {}) })) setEdit(null);
          }}>
            <label className="field">Label<input name="label" required maxLength={8} defaultValue={edit.label} placeholder="G04" /></label>
            <label className="field">Section<input name="section" required maxLength={40} defaultValue={edit.section} list="sections" /></label>
            <datalist id="sections">{[...new Set(tables?.map((t) => t.section))].map((s) => <option key={s} value={s} />)}</datalist>
            <label className="field">Type<select name="type" defaultValue={edit.type}><option value="dining">Dining</option><option value="game">Game</option></select></label>
            {cmd.note}
            <div className="row">
              <button className="primary grow" disabled={cmd.busy}>Save table</button>
              {edit.id && <button type="button" className="danger" disabled={cmd.busy} onClick={async () => {
                if (confirm(`Delete ${edit.label}? Its printed code stops working.`) && await cmd.send('deleteTable', { tableId: edit.id })) setEdit(null);
              }}>Delete table</button>}
            </div>
          </form>
        </Dialog>
      )}
    </section>
  );
}

const ROLE_TEXT = { waiter: 'Waiter', host: 'Host', lead: 'Chief waiter', station: 'Kitchen or drinks', cashier: 'Cashier', admin: 'Admin' };

function People({ me, stations }: { me: MemberDoc; stations: string[] }) {
  const people = useList<MemberDoc>('members', '').data?.toSorted((a, b) => a.name.localeCompare(b.name, 'tr'));
  const [edit, setEdit] = useState<Partial<MemberDoc> | null>(null);
  const cmd = useCommand();
  return (
    <section>
      <div className="toolbar"><button className="primary" onClick={() => setEdit({ active: true, roles: ['waiter'], stations: [] })}>New person</button></div>
      <div className="scroll"><table>
        <thead><tr><th>Name</th><th>Email</th><th>Roles</th><th>Stations</th><th>Access</th></tr></thead>
        <tbody>{people?.map((p) => (
          <tr key={p.id}><td><button className="quiet" onClick={() => setEdit(p)}>{p.name}</button></td><td data-l="Email">{p.email}</td>
            <td data-l="Roles">{p.roles.map((r) => ROLE_TEXT[r]).join(', ')}</td><td data-l="Stations">{p.stations?.join(', ')}</td><td data-l="Access">{p.active ? 'On' : 'Off'}</td></tr>
        ))}</tbody>
      </table></div>
      {edit && (
        <Dialog title={edit.id ? edit.name : 'New person'} onClose={() => setEdit(null)}>
          <form onSubmit={async (e) => {
            e.preventDefault();
            const f = new FormData(e.currentTarget);
            if (await cmd.send('saveMember', {
              ...(edit.id ? { uid: edit.id } : { email: String(f.get('email')) }),
              name: String(f.get('name')), password: String(f.get('password')), roles: f.getAll('roles'), stations: f.getAll('stations'), active: f.has('active'),
            })) setEdit(null);
          }}>
            <label className="field">Name<input name="name" required maxLength={60} defaultValue={edit.name} /></label>
            {!edit.id && <label className="field">Email<input name="email" type="email" required autoComplete="off" /></label>}
            <label className="field">{edit.id ? 'New password, leave empty to keep the current one' : 'First password, at least 10 characters'}
              <input name="password" type="password" minLength={10} required={!edit.id} autoComplete="new-password" /></label>
            <fieldset><legend>Roles</legend>{ROLES.map((r) => <label key={r} className="choice"><input type="checkbox" name="roles" value={r} defaultChecked={edit.roles?.includes(r)} /><span>{ROLE_TEXT[r]}</span></label>)}</fieldset>
            <fieldset><legend>Stations, for kitchen or drinks</legend>{stations.map((s) => <label key={s} className="choice"><input type="checkbox" name="stations" value={s} defaultChecked={edit.stations?.includes(s)} /><span>{s}</span></label>)}</fieldset>
            <label className="choice"><input type="checkbox" name="active" defaultChecked={edit.active} disabled={edit.id === me.id} /><span>Can sign in</span></label>
            {edit.id === me.id && <input type="hidden" name="active" value="on" />}
            {cmd.note}
            <button className="primary full" disabled={cmd.busy}>Save person</button>
          </form>
        </Dialog>
      )}
    </section>
  );
}

function Stations({ stations }: { stations: string[] }) {
  const [text, setText] = useState(stations.join('\n'));
  const [saved, setSaved] = useState(false);
  const cmd = useCommand();
  return (
    <form className="narrow" onSubmit={async (e) => {
      e.preventDefault();
      setSaved(!!await cmd.send('saveStations', { stations: text.split('\n').map((s) => s.trim()).filter(Boolean) }));
    }}>
      <p>Each menu item goes to one station. Give people their stations under Staff.</p>
      <label className="field">Stations, one per line<textarea rows={6} required value={text} onChange={(e) => { setText(e.target.value); setSaved(false); }} /></label>
      {cmd.note}{saved && <p className="notice good" role="status">Stations saved.</p>}
      <button className="primary" disabled={cmd.busy}>Save stations</button>
    </form>
  );
}
