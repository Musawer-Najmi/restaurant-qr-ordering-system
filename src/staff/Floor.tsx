import { where } from 'firebase/firestore';
import { BellRing, Clock, LayoutGrid, Rows3, Users } from 'lucide-react';
import { useState } from 'react';
import { ALERT_MINUTES, lineTotal, type MenuItem, type OrderLine, type Role } from '../../functions/src/shared';
import { calls, statuses } from '../i18n';
import {
  clock, duration, minutesSince, money, useDoc, useList, useMenu, useNow,
  type ArrivalDoc, type MemberDoc, type OrderDoc, type RequestDoc, type SessionDoc, type TableDoc,
} from '../lib';
import { CartDialog, ItemDialog, MenuList, useCart } from '../order';
import { Dialog, Stepper, Tile } from '../ui';
import { Ask, LoadError, Qr, useCommand } from './common';

export const STATE_TEXT: Record<TableDoc['state'], string> = {
  available: 'Free', occupied: 'Seated', bill_requested: 'Bill requested', at_cashier: 'At cashier', cleaning: 'Needs cleaning',
};

function alertsFor(t: TableDoc, open: RequestDoc[], now: number) {
  const out: string[] = [];
  const late = open.filter((r) => r.status === 'open' && minutesSince(r.openedAt, now) >= ALERT_MINUTES.call);
  if (late.length) out.push(`Call waiting ${duration(minutesSince(late[0].openedAt, now))}`);
  else if (open.length) out.push(open.length === 1 ? '1 call' : `${open.length} calls`);
  if (t.ready) out.push(`${t.ready} ready${minutesSince(t.readySince, now) >= ALERT_MINUTES.ready ? `, waiting ${duration(minutesSince(t.readySince, now))}` : ''}`);
  if (t.issues) out.push(t.issues === 1 ? '1 item needs an answer' : `${t.issues} items need an answer`);
  if (t.state === 'occupied' && !t.lastOrderAt && minutesSince(t.openedAt, now) >= ALERT_MINUTES.noOrder) out.push('No order yet');
  return out;
}

export function Floor({ me, role }: { me: MemberDoc; role: Role }) {
  const now = useNow();
  const tableList = useList<TableDoc>('tables', '');
  const tables = (tableList.data ?? []).toSorted((a, b) => a.label.localeCompare(b.label, 'tr', { numeric: true }));
  const requestList = useList<RequestDoc>('requests', 'open', where('status', 'in', ['open', 'accepted']));
  const requests = (requestList.data ?? [])
    .toSorted((a, b) => a.openedAt.toMillis() - b.openedAt.toMillis());
  const arrivalList = useList<ArrivalDoc>('arrivals', 'waiting', where('status', '==', 'waiting'));
  const arrivals = (arrivalList.data ?? [])
    .toSorted((a, b) => a.askedAt.toMillis() - b.askedAt.toMillis());
  const [section, setSection] = useState('');
  const [filter, setFilter] = useState<'all' | 'mine' | 'attention'>(role === 'waiter' ? 'mine' : 'all');
  const [asList, setAsList] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);
  const cmd = useCommand();

  const rows = tables.map((t) => ({ t, alerts: alertsFor(t, requests.filter((r) => r.tableId === t.id), now) }));
  const shown = rows.filter(({ t, alerts }) => (!section || t.section === section)
    && (filter === 'all' || (filter === 'attention' ? alerts.length : t.waiterId === me.id || t.state === 'available' || t.state === 'cleaning')));
  const sections = [...new Set(tables.map((t) => t.section))];
  const canAct = (r: RequestDoc) => role === 'lead' || (r.type !== 'change' && tables.find((t) => t.id === r.tableId)?.waiterId === me.id);
  const myCalls = requests.filter((r) => role !== 'waiter' || canAct(r));
  const current = tables.find((t) => t.id === openId);
  const own = role === 'waiter' ? tables.filter((t) => t.waiterId === me.id) : tables;
  const seated = own.filter((t) => t.sessionId);
  const sum = (f: (t: TableDoc) => number) => seated.reduce((n, t) => n + f(t), 0);
  const bills = own.filter((t) => t.state === 'bill_requested').length;
  const ready = sum((t) => t.ready);

  const side = (
    <aside className="hall-side">
      {arrivals.length > 0 && (
        <section className="calls">
          <h2>Guests waiting to order</h2>
          <ul>{arrivals.map((a) => <Arrival key={a.id} a={a} table={tables.find((t) => t.id === a.tableId)} role={role} now={now} />)}</ul>
        </section>
      )}
      {myCalls.length > 0 && (
        <section className="calls">
          <h2>Calls</h2>
          <ul>
            {myCalls.map((r) => {
              const age = minutesSince(r.openedAt, now);
              return (
                <li key={r.id} data-late={(r.status === 'open' && age >= ALERT_MINUTES.call) || undefined}>
                  <Tile label={r.tableLabel} state="occupied" />
                  <div className="line-main">
                    <strong>{calls.en[r.type]}</strong>
                    {r.detail && <span>{r.detail}</span>}
                    <span className="muted">{r.status === 'open' ? `Waiting ${duration(age)}` : `${r.ownerName} is on it`}</span>
                  </div>
                  {canAct(r) && (r.status === 'open'
                    ? <button className="primary" disabled={cmd.busy} onClick={() => cmd.send('resolveCall', { requestId: r.id, to: 'accepted' })}>Take it</button>
                    : <button disabled={cmd.busy} onClick={() => cmd.send('resolveCall', { requestId: r.id, to: 'done' })}>Done</button>)}
                </li>
              );
            })}
          </ul>
        </section>
      )}
    </aside>
  );
  const busy = arrivals.length > 0 || myCalls.length > 0;

  return (
    <>
      <LoadError of={[tableList, requestList, arrivalList]} />
      {cmd.note}
      <dl className="stats">
        <div><dt>{role === 'waiter' ? 'My tables' : 'Occupied'}</dt><dd>{role === 'waiter' ? seated.length : `${seated.length} of ${tables.length}`}</dd></div>
        <div><dt>Guests</dt><dd>{sum((t) => t.covers)}</dd></div>
        <div><dt>Open total</dt><dd>{money(sum((t) => t.total))}</dd></div>
        <div className={bills ? 'hot' : ''}><dt>Bills requested</dt><dd>{bills}</dd></div>
        <div className={ready ? 'hot' : ''}><dt>Ready to serve</dt><dd>{ready}</dd></div>
      </dl>
      <div className={busy ? 'hall busy' : 'hall'}>
      <div className="hall-main">
      <div className="toolbar">
        <div className="seg" role="group" aria-label="Filter tables">
          {(role === 'waiter' ? ['mine', 'attention', 'all'] as const : ['all', 'attention'] as const).map((f) => (
            <button key={f} aria-pressed={filter === f} onClick={() => setFilter(f)}>{{ mine: 'Mine and free', attention: 'Attention', all: 'All' }[f]}</button>
          ))}
        </div>
        <label>Section <select value={section} onChange={(e) => setSection(e.target.value)}>
          <option value="">All</option>{sections.map((s) => <option key={s}>{s}</option>)}
        </select></label>
        <div className="seg" role="group" aria-label="Layout">
          <button className="icon" aria-label="Show tiles" title="Show tiles" aria-pressed={!asList} onClick={() => setAsList(false)}><LayoutGrid size={18} /></button>
          <button className="icon" aria-label="Show list" title="Show list" aria-pressed={asList} onClick={() => setAsList(true)}><Rows3 size={18} /></button>
        </div>
      </div>

      {!shown.length && <p className="empty">{tables.length ? 'No tables match this filter.' : 'No tables yet. An admin adds them under Tables.'}</p>}
      {asList ? shown.length > 0 && (
        <div className="scroll"><table>
          <thead><tr><th>Table</th><th>State</th><th>Guests</th><th>Time</th><th>Last order</th><th>Waiter</th><th className="num">Total</th><th>Attention</th></tr></thead>
          <tbody>{shown.map(({ t, alerts }) => (
            <tr key={t.id}>
              <td><button className="quiet" onClick={() => setOpenId(t.id)}>{t.label}</button></td><td data-l="State">{STATE_TEXT[t.state]}</td><td data-l="Guests">{t.covers || ''}</td>
              <td data-l="Time">{t.openedAt && duration(minutesSince(t.openedAt, now))}</td><td data-l="Last order">{t.lastOrderAt && clock(t.lastOrderAt)}</td>
              <td data-l="Waiter">{t.waiterName}</td><td data-l="Total" className="price">{t.sessionId && money(t.total)}</td><td data-l="Attention">{alerts.join(', ')}</td>
            </tr>
          ))}</tbody>
        </table></div>
      ) : sections.filter((s) => shown.some(({ t }) => t.section === s)).map((s) => (
        <section key={s} className="room">
          <header><h2>{s}</h2><span className="muted">{tables.filter((t) => t.section === s && t.sessionId).length} of {tables.filter((t) => t.section === s).length} occupied</span></header>
          <div className="tiles">
            {shown.filter(({ t }) => t.section === s).map(({ t, alerts }) => (
              <button key={t.id} className={`table-tile st-${t.state}${alerts.length ? ' waiting' : ''}`} onClick={() => setOpenId(t.id)}>
                <span className="tt-head"><b>{t.label}</b><span className={`chip st-${t.state}`}>{STATE_TEXT[t.state]}</span></span>
                {t.sessionId ? (
                  <>
                    <span className="tt-meta">
                      <span><Users size={15} aria-label="Guests" />{t.covers}</span>
                      <span><Clock size={15} aria-label="Seated for" />{duration(minutesSince(t.openedAt, now))}</span>
                    </span>
                    <span className="tt-foot"><span className="muted">{t.waiterName}</span><span className="price">{money(t.total)}</span></span>
                  </>
                ) : <span className="tt-meta">{t.type === 'game' ? 'Game table' : 'Dining table'}</span>}
                {alerts.map((a) => <span key={a} className="flag"><BellRing size={15} />{a}</span>)}
              </button>
            ))}
          </div>
        </section>
      ))}
      </div>
      {busy && side}
      </div>

      {current && (
        <Dialog wide title={`${current.label}, ${STATE_TEXT[current.state].toLowerCase()}`} onClose={() => setOpenId(null)}>
          {current.sessionId ? <Visit key={current.sessionId} table={current} tables={tables} me={me} role={role} />
            : <Idle table={current} me={me} role={role} />}
        </Dialog>
      )}
    </>
  );
}

const useWaiters = (on: boolean) => (useList<MemberDoc>('members', on ? '' : null).data ?? [])
  .filter((m) => m.active && m.roles.some((r) => r === 'waiter' || r === 'lead'));

/** A walk-in who asked from their phone. Staff look at the table, then let them in. */
function Arrival({ a, table, role, now }: { a: ArrivalDoc; table?: TableDoc; role: Role; now: number }) {
  const cmd = useCommand();
  const free = table?.state === 'available';
  const picks = free && role !== 'waiter';
  const waiters = useWaiters(picks);
  const [waiterId, setWaiterId] = useState('');
  const answer = (accept: boolean) => cmd.send('answerArrival', { guestId: a.id, accept, ...(picks && accept ? { waiterId } : {}) });
  return (
    <li>
      <Tile label={a.tableLabel} state={table?.state} />
      <form className="line-main" onSubmit={(e) => { e.preventDefault(); void answer(true); }}>
        <strong>{a.covers} guests, waiting {duration(minutesSince(a.askedAt, now))}</strong>
        <span className="muted">{free ? 'Table is free' : table?.sessionId ? `Joins ${table.waiterName}'s party` : 'Table is not ready'}</span>
        {picks && (
          <select required aria-label={`Waiter for ${a.tableLabel}`} value={waiterId} onChange={(e) => setWaiterId(e.target.value)}>
            <option value="">Choose a waiter</option>{waiters.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
          </select>
        )}
        <div className="line-tools">
          <button className="primary" disabled={cmd.busy}>Let in</button>
          <button type="button" disabled={cmd.busy} onClick={() => answer(false)}>Decline</button>
        </div>
        {cmd.note}
      </form>
    </li>
  );
}

function Idle({ table, me, role }: { table: TableDoc; me: MemberDoc; role: Role }) {
  const [covers, setCovers] = useState(2);
  const picks = role !== 'waiter';
  const waiters = useWaiters(picks);
  const [waiterId, setWaiterId] = useState('');
  const cmd = useCommand();
  if (table.state === 'cleaning') {
    return <>{cmd.note}<p>The last party left. Clear and reset the table, then free it.</p>
      <button className="primary full" disabled={cmd.busy} onClick={() => cmd.send('markClean', { tableId: table.id })}>Table is clean</button></>;
  }
  return (
    <form onSubmit={(e) => { e.preventDefault(); void cmd.send('openVisit', { tableId: table.id, covers, waiterId: picks ? waiterId : me.id }); }}>
      {cmd.note}
      <div className="field"><span>Guests</span><Stepper value={covers} max={50} onChange={setCovers} labels={['Guests', 'One guest less', 'One guest more']} /></div>
      {picks && (
        <label className="field">Waiter
          <select required value={waiterId} onChange={(e) => setWaiterId(e.target.value)}>
            <option value="">Choose a waiter</option>{waiters.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
          </select>
        </label>
      )}
      <button className="primary full" disabled={cmd.busy}>Seat party at {table.label}</button>
    </form>
  );
}

type Ask = { kind: 'void'; order: OrderDoc; line: OrderLine } | { kind: 'change' } | null;

function Visit({ table, tables, me, role }: { table: TableDoc; tables: TableDoc[]; me: MemberDoc; role: Role }) {
  const id = table.sessionId!;
  const session = useDoc<SessionDoc>(`sessions/${id}`).data;
  const orders = (useList<OrderDoc>('orders', id, where('sessionId', '==', id)).data ?? []).toSorted((a, b) => b.round - a.round);
  const manages = role === 'host' || role === 'lead';
  const serves = role === 'lead' || (role === 'waiter' && table.waiterId === me.id);
  const waiters = useWaiters(manages);
  const [adding, setAdding] = useState(false);
  const [showCode, setShowCode] = useState(false);
  const [ask, setAsk] = useState<Ask>(null);
  const cmd = useCommand();
  if (!session) return <p className="empty">Loading</p>;

  if (adding) return <AddItems session={session} onDone={() => setAdding(false)} />;
  const move = (o: OrderDoc, ids: string[], to: string) => cmd.send('advanceItem', { orderId: o.id, lineIds: ids, to });
  const link = `${location.origin}/t/${table.id}?c=${session.code}`;
  const frozen = session.state === 'at_cashier';

  return (
    <div className="visit">
      {cmd.note}
      <div className="visit-head">
        <p>{session.covers} guests since {clock(session.openedAt)}, served by {session.waiterName}</p>
        <p className="total"><span>Total</span><strong>{money(session.total)}</strong></p>
      </div>
      <div className="row wrap">
        {serves && session.state === 'open' && <button className="primary" onClick={() => setAdding(true)}>Add items</button>}
        {(serves || manages) && session.state === 'open' && <button aria-expanded={showCode} onClick={() => setShowCode(!showCode)}>Visit code {session.code}</button>}
        {serves && session.state === 'open' && session.total > 0 && <button disabled={cmd.busy} onClick={() => cmd.send('requestBill', { sessionId: id })}>Request bill</button>}
        {serves && session.state === 'bill_requested' && <button disabled={cmd.busy} onClick={() => cmd.send('resumeVisit', { sessionId: id })}>Resume ordering</button>}
        {role === 'waiter' && serves && <button onClick={() => setAsk({ kind: 'change' })}>Ask lead for a correction</button>}
        {(serves || role === 'host') && session.total === 0 && <button disabled={cmd.busy} onClick={() => cmd.send('releaseVisit', { sessionId: id })}>Release table</button>}
      </div>
      {frozen && <p className="notice warn">{session.claimedName} has this bill at the cashier. Items are locked.</p>}
      {showCode && (
        <div className="code-card">
          <Qr url={link} label={`Code that joins ${table.label}`} />
          <div>
            <p>Guests scan this, or scan the printed code and type <strong>{session.code}</strong>.</p>
            <details><summary>Set up the table tablet</summary><p>Open this address on the tablet:</p><p className="url">{link}&d=tablet</p></details>
            <button disabled={cmd.busy} onClick={() => cmd.send('rotateCode', { sessionId: id })}>Make a new code</button>
          </div>
        </div>
      )}
      {ask?.kind === 'change' && (
        <Ask label="What should the lead correct?" action="Send to lead" busy={cmd.busy} onCancel={() => setAsk(null)}
          onSubmit={async (detail) => { if (await cmd.send('requestHelp', { sessionId: id, type: 'change', detail })) setAsk(null); }} />
      )}
      {manages && session.state === 'open' && (
        <div className="row wrap">
          <label>Waiter <select value={session.waiterId} disabled={cmd.busy} onChange={(e) => cmd.send('setWaiter', { sessionId: id, waiterId: e.target.value })}>
            {!waiters.some((w) => w.id === session.waiterId) && <option value={session.waiterId}>{session.waiterName}</option>}
            {waiters.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
          </select></label>
          <label>Move to <select value="" disabled={cmd.busy} onChange={(e) => cmd.send('moveVisit', { sessionId: id, toTableId: e.target.value })}>
            <option value="">Choose a free table</option>
            {tables.filter((t) => t.state === 'available').map((t) => <option key={t.id} value={t.id}>{t.label}</option>)}
          </select></label>
        </div>
      )}
      {!orders.length && <p className="empty">No orders yet.</p>}
      {orders.map((o) => {
        const ready = o.lines.filter((l) => l.status === 'ready').map((l) => l.id);
        return (
          <section key={o.id} className="round">
            <header>
              <h3>Round {o.round}, {clock(o.placedAt)} <span className="muted">{o.source === 'guest' ? 'by a guest' : `by ${o.byName}`}</span></h3>
              {serves && ready.length > 1 && <button disabled={cmd.busy} onClick={() => move(o, ready, 'served')}>Serve {ready.length} ready</button>}
            </header>
            <ul className="lines">
              {o.lines.map((l) => (
                <li key={l.id} data-void={l.status === 'void' || undefined}>
                  <div className="line-main">
                    <strong>{l.qty} × {l.name.en}</strong>
                    {l.options.map((x) => <span key={x.en} className="muted">{x.en}</span>)}
                    {l.note && <span>“{l.note}”</span>}
                    {l.voidReason && <span className="muted">Void: {l.voidReason}</span>}
                    {l.status === 'held' && <span className="flag">The station needs an answer from the guest</span>}
                    {l.status === 'unavailable' && <span className="flag">Sold out. Offer a substitute, then the lead voids this line</span>}
                  </div>
                  <span className={`status s-${l.status}`}>{l.status === 'held' ? 'On hold' : statuses.en[l.status]}</span>
                  <span className="price">{money(lineTotal(l))}</span>
                  <div className="line-tools">
                    {serves && l.status === 'ready' && <button className="primary" disabled={cmd.busy} onClick={() => move(o, [l.id], 'served')}>Served</button>}
                    {serves && l.status === 'held' && <button disabled={cmd.busy} onClick={() => move(o, [l.id], 'queued')}>Guest confirmed</button>}
                    {role === 'lead' && l.status !== 'void' && !frozen && <button className="quiet" onClick={() => setAsk({ kind: 'void', order: o, line: l })}>Void</button>}
                  </div>
                  {ask?.kind === 'void' && ask.order.id === o.id && ask.line.id === l.id && (
                    <Ask danger label={`Reason for voiding ${money(l.qty * l.unit)}`} action="Void item" busy={cmd.busy} onCancel={() => setAsk(null)}
                      onSubmit={async (reason) => { if (await cmd.send('voidLine', { orderId: o.id, lineId: l.id, reason })) setAsk(null); }} />
                  )}
                </li>
              ))}
            </ul>
          </section>
        );
      })}
    </div>
  );
}

function AddItems({ session, onDone }: { session: SessionDoc; onDone: () => void }) {
  const { items, soldOut } = useMenu();
  const [picked, setPicked] = useState<MenuItem | null>(null);
  const [review, setReview] = useState(false);
  const cart = useCart(session.id, items, soldOut, onDone);
  return (
    <div>
      <div className="row sticky">
        <button onClick={onDone}>Back</button>
        <button className="primary grow" disabled={!cart.count} onClick={() => setReview(true)}>Review order<span>{cart.count} {cart.count === 1 ? 'item' : 'items'}, {money(cart.total)}</span></button>
      </div>
      {items ? <MenuList items={items} soldOut={soldOut} lang="en" onPick={setPicked} /> : <p className="empty">Loading</p>}
      {picked && <ItemDialog item={picked} soldOut={!!soldOut[picked.id]} lang="en" onClose={() => setPicked(null)} onAdd={cart.locked ? undefined : cart.add} />}
      {review && <CartDialog cart={cart} tableLabel={session.tableLabel} lang="en" onClose={() => setReview(false)} />}
    </div>
  );
}
