import { where } from 'firebase/firestore';
import { useState } from 'react';
import { isOpenLine, lineTotal, venueDay } from '../../functions/src/shared';
import { statuses } from '../i18n';
import {
  clock, duration, minutesSince, money, parseMoney, useDoc, useList, useNow,
  type AdjustmentDoc, type BillDoc, type BillLine, type MemberDoc, type OrderDoc, type SessionDoc,
} from '../lib';
import { Tile } from '../ui';
import { Ask, LoadError, useCommand } from './common';

const RANK = { at_cashier: 1, bill_requested: 0, open: 2, closed: 3 };
const TAG = { at_cashier: 'at_cashier', bill_requested: 'bill_requested', open: 'occupied', closed: 'cleaning' };

export function Cashier({ me }: { me: MemberDoc }) {
  const [view, setView] = useState<'open' | 'closed'>('open');
  const [search, setSearch] = useState('');
  const [chosen, setChosen] = useState<string | null>(null);
  const now = useNow();
  const live = useList<SessionDoc>('sessions', 'live', where('state', 'in', ['open', 'bill_requested', 'at_cashier']));
  const wait = (s: SessionDoc) => (s.billRequestedAt ?? s.openedAt).toMillis();
  const q = search.trim().toUpperCase();
  const sessions = (live.data ?? [])
    .filter((s) => !q || s.tableLabel.includes(q) || s.id.toUpperCase().startsWith(q.split('-')[0]))
    .toSorted((a, b) => RANK[a.state] - RANK[b.state] || wait(a) - wait(b));
  const current = live.data?.find((s) => s.id === chosen);

  return (
    <>
      <LoadError of={[live]} />
      <div className="toolbar">
        <div className="seg" role="group" aria-label="Bills">
          <button aria-pressed={view === 'open'} onClick={() => setView('open')}>Open tables</button>
          <button aria-pressed={view === 'closed'} onClick={() => setView('closed')}>Closed bills</button>
        </div>
      </div>
      {view === 'closed' ? <ClosedBills canAdjust /> : (
        <div className="split">
          <section className="queue">
            <input type="search" aria-label="Search by table or bill" placeholder="Table or bill reference" value={search} onChange={(e) => setSearch(e.target.value)} />
            {live.data && !sessions.length && <p className="empty">{q ? 'No open table matches. Look under closed bills.' : 'No open tables.'}</p>}
            <ul>
              {sessions.map((s) => (
                <li key={s.id}>
                  <button className="queue-row" aria-current={s.id === chosen || undefined} onClick={() => setChosen(s.id)}>
                    <Tile label={s.tableLabel} state={TAG[s.state]} />
                    <span className="line-main">
                      <strong>{s.state === 'bill_requested' ? `Bill requested ${duration(minutesSince(s.billRequestedAt, now))} ago`
                        : s.state === 'at_cashier' ? `With ${s.claimedBy === me.id ? 'you' : s.claimedName}` : 'Still ordering'}</strong>
                      <span className="muted">{s.covers} guests, {s.waiterName}</span>
                    </span>
                    <span className="price">{money(s.total)}</span>
                  </button>
                </li>
              ))}
            </ul>
          </section>
          <section className="desk">
            {current && <button className="back" onClick={() => setChosen(null)}>Back to all tables</button>}
            {current ? <Account key={current.id} s={current} me={me} /> : <p className="empty">{chosen ? 'That visit is closed. Choose another table.' : 'Choose a table to see its bill.'}</p>}
          </section>
        </div>
      )}
    </>
  );
}

function Account({ s, me }: { s: SessionDoc; me: MemberDoc }) {
  const orders = (useList<OrderDoc>('orders', s.id, where('sessionId', '==', s.id)).data ?? []).toSorted((a, b) => a.round - b.round);
  const bill = useDoc<BillDoc>(s.billId && `bills/${s.billId}`).data;
  const cmd = useCommand();
  const [ask, setAsk] = useState<'withdraw' | 'hold' | null>(null);
  const [noSale, setNoSale] = useState(false);
  const lines: BillLine[] = orders.flatMap((o) => o.lines.map((l) => ({ ...l, orderId: o.id, round: o.round, placedAt: o.placedAt, source: o.source })));
  const waiting = lines.filter((l) => isOpenLine(l.status)).length;
  const mine = s.claimedBy === me.id;

  return (
    <>
      <header className="desk-head">
        <Tile label={s.tableLabel} state={TAG[s.state]} />
        <div><h2>{bill ? `Bill ${bill.ref}` : 'Running bill'}</h2><p className="muted">Revision {s.revision}, opened {clock(s.openedAt)}</p></div>
      </header>
      {cmd.note}
      <BillTable lines={bill?.lines ?? lines} total={bill?.amount ?? s.total} live={!bill} />

      {s.state === 'open' && (s.total > 0
        ? <button className="primary full" disabled={cmd.busy} onClick={() => cmd.send('requestBill', { sessionId: s.id })}>Pause ordering and review</button>
        : <button className="full" disabled={cmd.busy} onClick={() => cmd.send('releaseVisit', { sessionId: s.id })}>Release table, nothing due</button>)}

      {s.state === 'bill_requested' && (
        <>
          {waiting > 0 && <p className="notice warn">{waiting} {waiting === 1 ? 'item is' : 'items are'} not served or void yet. The floor team has to finish them first.</p>}
          <div className="row">
            {s.total > 0
              ? <button className="primary grow" disabled={cmd.busy || waiting > 0} onClick={() => cmd.send('freezeBill', { sessionId: s.id, revision: s.revision })}>Freeze bill at {money(s.total)}</button>
              : <button className="grow" disabled={cmd.busy} onClick={() => cmd.send('releaseVisit', { sessionId: s.id })}>Release table, nothing due</button>}
            <button disabled={cmd.busy} onClick={() => cmd.send('resumeVisit', { sessionId: s.id })}>Resume ordering</button>
          </div>
        </>
      )}

      {s.state === 'at_cashier' && bill && (mine ? (
        <>
          {bill.status === 'hold' && <p className="notice warn">On hold: {bill.note}. Check the register for this sale before you do anything else.</p>}
          <form className="settle" onSubmit={(e) => {
            e.preventDefault();
            const f = new FormData(e.currentTarget);
            void cmd.send('confirmExternalSale', {
              sessionId: s.id, revision: bill.revision, amount: parseMoney(String(f.get('amount'))) ?? 0, externalRef: String(f.get('ref')),
            });
          }}>
            <p>Take {money(bill.amount)} on the register, then copy its result here.</p>
            <div className="row wrap">
              <label className="field grow">Amount on the register<input name="amount" inputMode="decimal" autoComplete="off" placeholder="0.00" pattern="\s*\d{1,7}([.,]\d{1,2})?\s*" title="For example 375.00" required /></label>
              <label className="field grow">Register reference<input name="ref" autoComplete="off" maxLength={60} required /></label>
            </div>
            <button className="primary full" disabled={cmd.busy}>Confirm sale and close table</button>
          </form>
          {ask === null && (
            <div className="row">
              <button onClick={() => setAsk('withdraw')}>Withdraw bill</button>
              {bill.status !== 'hold' && <button onClick={() => setAsk('hold')}>Register result unknown</button>}
            </div>
          )}
          {ask === 'hold' && <Ask label="What happened at the register?" action="Put on hold" busy={cmd.busy} onCancel={() => setAsk(null)}
            onSubmit={async (note) => { if (await cmd.send('holdBill', { sessionId: s.id, note })) setAsk(null); }} />}
          {ask === 'withdraw' && (
            <>
              <label className="choice"><input type="checkbox" checked={noSale} onChange={(e) => setNoSale(e.target.checked)} /><span>I checked: the register completed no sale</span></label>
              <Ask danger label="Reason for withdrawing" action="Withdraw bill" busy={cmd.busy || !noSale} onCancel={() => setAsk(null)}
                onSubmit={(reason) => cmd.send('withdrawBill', { sessionId: s.id, reason, noSale })} />
            </>
          )}
        </>
      ) : <p className="notice warn">{s.claimedName} is handling this bill. You can read it but not change it.</p>)}
    </>
  );
}

function BillTable({ lines, total, live = false }: { lines: BillLine[]; total: number; live?: boolean }) {
  return (
    <div className="scroll"><table className="bill-table">
      <thead><tr><th>Item</th><th>Time</th>{live && <th>State</th>}<th className="num">Qty</th><th className="num">Unit price</th><th className="num">Amount</th></tr></thead>
      <tbody>
        {lines.map((l) => (
          <tr key={l.orderId + l.id} data-void={l.status === 'void' || undefined}>
            <td>{l.name.tr} / {l.name.en}{l.options.length > 0 && <span className="muted"> {l.options.map((o) => o.en).join(', ')}</span>}</td>
            <td data-l="Time">{clock(l.placedAt)}</td>
            {live && <td data-l="State">{l.status === 'held' ? 'On hold' : statuses.en[l.status]}</td>}
            <td data-l="Qty" className="price">{l.qty}</td><td data-l="Unit price" className="price">{money(l.unit)}</td><td data-l="Amount" className="price">{l.status === 'void' ? 'Void' : money(lineTotal(l))}</td>
          </tr>
        ))}
      </tbody>
      <tfoot><tr><th colSpan={live ? 5 : 4}>Total due</th><td className="price">{money(total)}</td></tr></tfoot>
    </table></div>
  );
}

/** One closing day of settled bills, for shift sign-off against the register. */
export function ClosedBills({ canAdjust = false }: { canAdjust?: boolean }) {
  const [day, setDay] = useState(() => venueDay(new Date()));
  const [ref, setRef] = useState('');
  const [open, setOpen] = useState('');
  const cmd = useCommand();
  const byRef = ref.trim().toUpperCase();
  const found = useList<BillDoc>('bills', byRef ? `ref:${byRef}` : `day:${day}`,
    ...(byRef ? [where('ref', '==', byRef)] : [where('closedDate', '==', day), where('status', '==', 'settled')]));
  const adjustments = useList<AdjustmentDoc>('adjustments', day, where('date', '==', day)).data ?? [];
  const bills = (found.data ?? []).toSorted((a, b) => (a.closedAt?.toMillis() ?? 0) - (b.closedAt?.toMillis() ?? 0));
  const sum = bills.reduce((n, b) => n + b.amount, 0);
  const adjusted = adjustments.reduce((n, a) => n + a.amount, 0);
  return (
    <section>
      <div className="toolbar">
        <label>Closed on <input type="date" value={day} onChange={(e) => { if (e.target.value) { setDay(e.target.value); setRef(''); } }} /></label>
        <label>Bill reference <input value={ref} onChange={(e) => setRef(e.target.value)} placeholder="For example AB12CD-7" /></label>
      </div>
      {!byRef && <p className="total"><span>{bills.length} bills{adjusted ? `, adjustments ${money(adjusted)}` : ''}</span><strong>{money(sum)}</strong></p>}
      {found.data && !bills.length && <p className="empty">{byRef ? 'No bill has that reference.' : 'No bills closed on this day.'}</p>}
      {cmd.note}
      {bills.length > 0 && (
        <div className="scroll"><table>
          <thead><tr><th>Bill</th><th>Table</th><th>Closed</th><th>Cashier</th><th>Register reference</th><th className="num">Amount</th></tr></thead>
          <tbody>{bills.map((b) => (
            <tr key={b.id}>
              <td><button className="quiet" aria-expanded={open === b.id} onClick={() => setOpen(open === b.id ? '' : b.id)}>{b.ref}</button></td>
              <td data-l="Table">{b.tableLabel}</td><td data-l="Closed">{b.closedAt ? clock(b.closedAt) : b.status}</td><td data-l="Cashier">{b.cashierName}</td><td data-l="Register reference">{b.externalRef}</td><td data-l="Amount" className="price">{money(b.amount)}</td>
            </tr>
          ))}</tbody>
        </table></div>
      )}
      {bills.filter((b) => b.id === open).map((b) => (
        <section key={b.id} className="round">
          <h2>Bill {b.ref}</h2>
          <BillTable lines={b.lines} total={b.amount} />
          {canAdjust && b.status === 'settled' && (
            <form className="ask" onSubmit={async (e) => {
              e.preventDefault();
              const form = e.currentTarget;
              const f = new FormData(form);
              if (await cmd.send('recordAdjustment', {
                billId: b.id, amount: parseMoney(String(f.get('amount'))) ?? 0, reason: String(f.get('reason')), externalRef: String(f.get('ref')),
              })) form.reset();
            }}>
              <h3>Record a register correction</h3>
              <div className="row wrap">
                <label className="field">Amount, minus for refunds<input name="amount" required pattern="\s*-?\d{1,7}([.,]\d{1,2})?\s*" placeholder="-45.00" /></label>
                <label className="field grow">Reason<input name="reason" required maxLength={140} /></label>
                <label className="field">Register reference<input name="ref" required maxLength={60} /></label>
              </div>
              <button disabled={cmd.busy}>Record correction</button>
            </form>
          )}
        </section>
      ))}
      {!byRef && adjustments.length > 0 && (
        <>
          <h2>Corrections</h2>
          <ul className="lines">{adjustments.map((a) => (
            <li key={a.id}><div className="line-main"><strong>Bill {a.billRef}</strong><span className="muted">{a.reason}, {a.externalRef}, {a.byName}</span></div><span className="price">{money(a.amount)}</span></li>
          ))}</ul>
        </>
      )}
    </section>
  );
}
