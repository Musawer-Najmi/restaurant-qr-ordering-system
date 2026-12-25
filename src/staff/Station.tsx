import { where } from 'firebase/firestore';
import { useState } from 'react';
import { ALERT_MINUTES } from '../../functions/src/shared';
import { duration, minutesSince, useList, useMenu, useNow, type MemberDoc, type TicketDoc } from '../lib';
import { Tile } from '../ui';
import { LoadError, useCommand } from './common';

const cap = (s: string) => s[0].toLocaleUpperCase('en') + s.slice(1);

export function Station({ me }: { me: MemberDoc }) {
  const [only, setOnly] = useState('');
  const [stock, setStock] = useState(false);
  const [more, setMore] = useState('');
  const now = useNow();
  const cmd = useCommand();
  const { items, soldOut } = useMenu();
  const key = me.stations.join(',');
  const live = useList<TicketDoc>('tickets', key, where('station', 'in', me.stations), where('active', '==', true));
  const tickets = (live.data ?? []).filter((t) => !only || t.station === only).toSorted((a, b) => a.createdAt.toMillis() - b.createdAt.toMillis());
  const move = (t: TicketDoc, ids: string[], to: string) => { setMore(''); void cmd.send('advanceItem', { orderId: t.orderId, lineIds: ids, to }); };

  return (
    <>
      <LoadError of={[live]} />
      {cmd.note}
      <div className="toolbar">
        {me.stations.length > 1 && (
          <div className="seg" role="group" aria-label="Station">
            {['', ...me.stations].map((s) => <button key={s} aria-pressed={only === s} onClick={() => setOnly(s)}>{s ? cap(s) : 'All stations'}</button>)}
          </div>
        )}
        <span className="muted grow">{tickets.length} open {tickets.length === 1 ? 'ticket' : 'tickets'}</span>
        <button aria-pressed={stock} onClick={() => setStock(!stock)}>{stock ? 'Back to tickets' : 'Mark items sold out'}</button>
      </div>

      {stock ? (
        <ul className="lines stock">
          {items?.filter((i) => me.stations.includes(i.station)).map((i) => (
            <li key={i.id}>
              <div className="line-main"><strong>{i.name.en}</strong><span className="muted">{i.name.tr}</span></div>
              <span className={soldOut[i.id] ? 'flag' : 'muted'}>{soldOut[i.id] ? 'Sold out' : 'On sale'}</span>
              <button disabled={cmd.busy} onClick={() => cmd.send('setAvailability', { itemId: i.id, available: !!soldOut[i.id] })}>
                {soldOut[i.id] ? 'Put back on sale' : 'Mark sold out'}
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <div className="tickets">
          {live.data && !tickets.length && <p className="empty">No open tickets. New orders appear here on their own.</p>}
          {tickets.map((t) => {
            const queued = t.lines.filter((l) => l.status === 'queued').map((l) => l.id);
            const working = t.lines.filter((l) => l.status === 'queued' || l.status === 'preparing').map((l) => l.id);
            const age = working.length ? minutesSince(t.createdAt, now) : 0;
            return (
              <article key={t.id} className="ticket" data-age={age >= ALERT_MINUTES.ticketLate ? 'late' : age >= ALERT_MINUTES.ticketSlow ? 'slow' : undefined}>
                <header>
                  <Tile label={t.tableLabel} state="occupied" />
                  <div><h2>Round {t.round}{t.repeat && <span className="muted"> repeat</span>}</h2><span className="muted">{cap(t.station)}</span></div>
                  <time>{duration(minutesSince(t.createdAt, now))}</time>
                </header>
                <ul>
                  {t.lines.map((l) => {
                    const stop = l.status === 'void' && l.voidAck === false;
                    if (l.status === 'void' && !stop) return null;
                    const active = l.status === 'queued' || l.status === 'preparing';
                    return (
                      <li key={l.id} className={`s-${l.status}`}>
                        <div className="line-main">
                          <strong>{l.qty} × {l.name.en}</strong>
                          <span className="muted">{l.name.tr}</span>
                          {l.options.map((o) => <span key={o.en}>{o.en}</span>)}
                          {l.note && <span className="kitchen-note">{l.note}</span>}
                          {stop && <span className="flag">Stop. {l.voidReason}</span>}
                          {l.status === 'held' && <span className="flag">Waiting for the guest's answer</span>}
                          {l.status === 'ready' && <span className="status s-ready">Ready</span>}
                          {l.status === 'unavailable' && <span className="muted">Marked sold out</span>}
                        </div>
                        <div className="line-tools">
                          {l.status === 'queued' && <button disabled={cmd.busy} onClick={() => move(t, [l.id], 'preparing')}>Start</button>}
                          {active && <button className={working.length > 1 ? '' : 'primary'} disabled={cmd.busy} onClick={() => move(t, [l.id], 'ready')}>Ready</button>}
                          {active && <button className="quiet" aria-expanded={more === t.id + l.id} onClick={() => setMore(more === t.id + l.id ? '' : t.id + l.id)}>Problem</button>}
                          {stop && <button className="danger" disabled={cmd.busy} onClick={() => cmd.send('ackVoid', { orderId: t.orderId, lineIds: [l.id] })}>Stopped</button>}
                          {(l.status === 'held' || more === t.id + l.id) && (
                            <>
                              {active && <button disabled={cmd.busy} onClick={() => move(t, [l.id], 'held')}>Ask the guest</button>}
                              <button disabled={cmd.busy} onClick={() => move(t, [l.id], 'unavailable')}>Sold out</button>
                            </>
                          )}
                        </div>
                      </li>
                    );
                  })}
                </ul>
                {working.length > 1 && (
                  <footer className="row">
                    {queued.length > 1 && <button disabled={cmd.busy} onClick={() => move(t, queued, 'preparing')}>Start all</button>}
                    <button className="primary grow" disabled={cmd.busy} onClick={() => move(t, working, 'ready')}>All ready</button>
                  </footer>
                )}
              </article>
            );
          })}
        </div>
      )}
    </>
  );
}
