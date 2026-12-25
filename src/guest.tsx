import { onAuthStateChanged, signInAnonymously, type User } from 'firebase/auth';
import type { Timestamp } from 'firebase/firestore';
import { BookOpen, ClipboardList, ConciergeBell, Receipt } from 'lucide-react';
import { useEffect, useState } from 'react';
import { GUEST_CALLS, lineTotal, type Lang, type MenuItem, type OrderLine } from '../functions/src/shared';
import { auth, CommandError, run } from './firebase';
import { Install } from './install';
import { calls, errorText, statuses, strings } from './i18n';
import { clock, money, useDoc, useList, useMenu, useOnline, type ArrivalDoc } from './lib';
import { CartDialog, ItemDialog, MenuList, useCart } from './order';
import { Stepper, Tile } from './ui';

type View = {
  tableLabel: string; state: 'open' | 'bill_requested' | 'at_cashier' | 'closed'; total: number; revision: number;
  billRef: string | null; calls: Record<string, { status: 'open' | 'accepted' }>;
};
type Round = { id: string; round: number; source: 'guest' | 'staff'; placedAt: Timestamp; lines: (OrderLine & { sel: Record<string, string> })[] };
const TABS = { menu: BookOpen, orders: ClipboardList, bill: Receipt, help: ConciergeBell };
type Tab = keyof typeof TABS;

export function Guest({ tableId }: { tableId: string | null }) {
  const [lang, setLang] = useState<Lang>(() => (localStorage.getItem('lang') === 'tr' ? 'tr' : 'en'));
  const [user, setUser] = useState<User | null>();
  const [saved, setSaved] = useState(() => localStorage.getItem('visit'));
  const [tab, setTab] = useState<Tab>('menu');
  const [picked, setPicked] = useState<MenuItem | null>(null);
  const [cartOpen, setCartOpen] = useState(false);
  const [notice, setNotice] = useState<{ text: string; bad?: boolean } | null>(null);
  const t = strings[lang];
  const online = useOnline();
  const { items, soldOut, missing } = useMenu();

  useEffect(() => onAuthStateChanged(auth, setUser), []);
  useEffect(() => { document.documentElement.lang = lang; localStorage.setItem('lang', lang); }, [lang]);

  // The grant is the switch for everything private. When it goes, every private listener goes with it.
  const grant = useDoc<{ active: boolean; orderIds: string[] }>(saved && user ? `sessions/${saved}/guests/${user.uid}` : null);
  const sessionId = saved && grant.data?.active ? saved : null;
  const viewSnap = useDoc<View>(sessionId && `guestViews/${sessionId}`);
  const view = viewSnap.data;
  const arrival = useDoc<ArrivalDoc>(!saved && user?.isAnonymous ? `arrivals/${user.uid}` : null).data;
  const enter = (id: string) => { localStorage.setItem('visit', id); setSaved(id); setNotice({ text: strings[lang].seatedNow }); };
  // Staff let this phone in. The visit that just ended is ignored, because its answer is still on record.
  const letIn = arrival?.status === 'accepted' && arrival.sessionId !== localStorage.getItem('ended') ? arrival.sessionId : null;
  useEffect(() => {
    if (letIn) enter(letIn);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [letIn]);
  const rounds = (useList<Round>(`guestViews/${sessionId}/rounds`, sessionId).data ?? []).toSorted((a, b) => a.round - b.round);

  const cart = useCart(sessionId, items, soldOut, (how) => {
    setCartOpen(false);
    setTab('orders');
    setNotice({ text: strings[lang][how] });
  });

  // When access ends, the refused bill listener can arrive without the grant's own update, so either one counts.
  const refused = [grant.error, viewSnap.error].includes('permission-denied');
  const lost = !!saved && user !== undefined
    && (user === null || grant.data === null || grant.data?.active === false || view?.state === 'closed' || refused);
  useEffect(() => {
    if (!lost) return;
    localStorage.setItem('ended', saved!);
    localStorage.removeItem('visit');
    sessionStorage.clear();
    setSaved(null);
    setCartOpen(false);
    setTab('menu');
    setNotice({ text: strings[lang].ended });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lost]);

  const act = (op: string, args: object = {}) => run(op, { sessionId, ...args }).then(
    () => setNotice(null),
    (e: CommandError) => setNotice({ text: errorText(lang, e.reason, e.message), bad: true }),
  );
  const seated = !!sessionId && !!view;
  const ordering = seated && view.state === 'open';
  const mine = rounds.filter((r) => grant.data?.orderIds.includes(r.id));

  const repeat = (r: Round) => {
    for (const l of r.lines.filter((x) => x.status !== 'void')) {
      const item = items?.find((i) => i.id === l.itemId);
      // Start from today's price. Sold-out items stay visible in the cart with a warning.
      const unit = item ? item.price + item.options.reduce((n, o) => n + (o.choices.find((c) => c.id === l.sel[o.id])?.delta ?? 0), 0) : l.unit;
      cart.add({ itemId: l.itemId, options: l.sel, qty: l.qty, note: '', expectedUnit: unit });
    }
    setCartOpen(true);
  };

  return (
    <div className="guest">
      <header className="top">
        {seated ? <Tile label={view.tableLabel} state="occupied" /> : null}
        <h1>{import.meta.env.VITE_VENUE_NAME || t.menu}</h1>
        <div className="langs" role="group" aria-label={t.language}>
          {(['en', 'tr'] as const).map((l) => (
            <button key={l} type="button" aria-pressed={lang === l} lang={l} onClick={() => setLang(l)}>{l === 'en' ? 'English' : 'Türkçe'}</button>
          ))}
        </div>
      </header>

      <div aria-live="polite" className="notices">
        {!online && <p className="notice bad">{t.offline}</p>}
        {notice && (
          <p className={`notice ${notice.bad ? 'bad' : 'good'}`}>{notice.text}
            <button type="button" className="quiet" onClick={() => setNotice(null)}>{t.close}</button>
          </p>
        )}
        {seated && view.state === 'bill_requested' && <p className="notice warn">{t.billAsked}</p>}
        {seated && view.state === 'at_cashier' && <p className="notice warn">{t.payCashier}</p>}
      </div>

      <main>
        {tab === 'menu' && (
          <>
            {!saved && user !== undefined && <Join tableId={tableId} arrival={arrival ?? null} lang={lang} onJoined={enter} />}
            {items ? <MenuList items={items} soldOut={soldOut} lang={lang} onPick={setPicked} />
              : <p className="empty">{missing ? t.menuMissing : t.loading}</p>}
            {!saved && <footer className="foot"><Install label={t.install} iosHint={t.iosInstall} /><a href="/staff">{t.staff}</a></footer>}
          </>
        )}

        {tab === 'orders' && online && (mine.length ? mine.toReversed().map((r) => (
          <section key={r.id} className="round">
            <header><h2>{t.round} {r.round}</h2><time>{clock(r.placedAt)}</time></header>
            <Lines lines={r.lines} lang={lang} />
            {ordering && !cart.locked && <button type="button" onClick={() => repeat(r)}>{t.again}</button>}
          </section>
        )) : <p className="empty">{t.noOrders}</p>)}

        {tab === 'bill' && seated && online && (
          <section className="bill">
            <h2>{t.bill}, {view.tableLabel}</h2>
            {view.billRef && <p className="muted">{t.billRef} {view.billRef}</p>}
            {rounds.length ? rounds.map((r) => (
              <div key={r.id}>
                <h3>{t.round} {r.round}, {clock(r.placedAt)}{' '}
                  <span className="muted">{r.source === 'staff' ? t.byStaff : grant.data?.orderIds.includes(r.id) ? t.yours : ''}</span></h3>
                <Lines lines={r.lines} lang={lang} amounts />
              </div>
            )) : <p className="empty">{t.emptyBill}</p>}
            <p className="total"><span>{t.total}</span><strong>{money(view.total, lang)}</strong></p>
            <p className="muted">{t.payCashier}. {t.notInvoice}</p>
            {view.state === 'open' && rounds.length > 0 && <button type="button" className="primary full" onClick={() => act('requestBill')}>{t.askBill}</button>}
            {view.state === 'bill_requested' && <button type="button" className="full" onClick={() => act('resumeVisit')}>{t.resume}</button>}
          </section>
        )}

        {tab === 'help' && seated && (
          <section>
            <h2>{t.help}</h2>
            <p className="muted">{t.helpIntro}</p>
            <div className="help">
              {GUEST_CALLS.map((type) => {
                const status = view.calls[type]?.status;
                return (
                  <button key={type} type="button" disabled={!!status || !online} onClick={() => act('requestHelp', { type })}>
                    <strong>{calls[lang][type]}</strong>
                    {status && <span>{status === 'open' ? t.callOpen : t.callAccepted}</span>}
                  </button>
                );
              })}
            </div>
          </section>
        )}
      </main>

      {seated && (
        <div className="dock">
          {cart.count > 0 && (
            <button type="button" className="primary full" onClick={() => setCartOpen(true)}>
              {t.review}<span>{cart.count} {cart.count === 1 ? t.oneItem : t.openCart}, {money(cart.total, lang)}</span>
            </button>
          )}
          <nav>
            {(Object.keys(TABS) as Tab[]).map((k) => {
              const Icon = TABS[k];
              return (
                <button key={k} type="button" aria-current={tab === k ? 'page' : undefined} onClick={() => { setTab(k); scrollTo(0, 0); }}>
                  <Icon size={21} /><span>{t[k]}</span>
                </button>
              );
            })}
          </nav>
        </div>
      )}

      {picked && (
        <ItemDialog item={picked} soldOut={!!soldOut[picked.id]} lang={lang} onClose={() => setPicked(null)}
          onAdd={ordering && !cart.locked ? cart.add : undefined}
          onStart={saved ? undefined : () => { setPicked(null); scrollTo(0, 0); document.querySelector<HTMLElement>('.join input, .join button')?.focus(); }} />
      )}
      {cartOpen && seated && <CartDialog cart={cart} tableLabel={view.tableLabel} lang={lang} onClose={() => setCartOpen(false)} />}
    </div>
  );
}

function Lines({ lines, lang, amounts = false }: { lines: OrderLine[]; lang: Lang; amounts?: boolean }) {
  return (
    <ul className="lines">
      {lines.map((l) => (
        <li key={l.id} data-void={l.status === 'void' || undefined}>
          <div className="line-main">
            <strong>{l.qty} × {l.name[lang]}</strong>
            {l.options.map((o) => <span key={o.en} className="muted">{o[lang]}</span>)}
          </div>
          {amounts ? <span className="price">{l.status === 'void' ? statuses[lang].void : money(lineTotal(l), lang)}</span>
            : <span className={`status s-${l.status}`}>{statuses[lang][l.status]}</span>}
        </li>
      ))}
    </ul>
  );
}

function Join({ tableId, arrival, lang, onJoined }: {
  tableId: string | null; arrival: ArrivalDoc | null; lang: Lang; onJoined: (sessionId: string) => void;
}) {
  const t = strings[lang];
  const [params] = useState(() => new URLSearchParams(location.search));
  const [code, setCode] = useState(params.get('c') ?? '');
  const [withCode, setWithCode] = useState(params.has('c'));
  const [label, setLabel] = useState('');
  const [covers, setCovers] = useState(2);
  const [again, setAgain] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  if (arrival?.status === 'waiting' && !again) {
    return (
      <section className="join" role="status">
        <h2>{t.waitTitle}</h2>
        <p>{t.table} {arrival.tableLabel}. {t.waitText}</p>
        <button type="button" onClick={() => setAgain(true)}>{t.change}</button>
      </section>
    );
  }
  const table = tableId ? { tableId } : { tableLabel: label };
  return (
    <form className="join" onSubmit={async (e) => {
      e.preventDefault();
      setBusy(true);
      setError('');
      try {
        // An account is created only here, never for people who just read the menu.
        if (!auth.currentUser) await signInAnonymously(auth);
        if (withCode) {
          const { sessionId } = await run<{ sessionId: string }>('joinVisit', { ...table, code, kind: params.get('d') === 'tablet' ? 'tablet' : 'phone' });
          history.replaceState(null, '', location.pathname);
          onJoined(sessionId);
          return;
        }
        await run('askToSit', { ...table, covers });
        setAgain(false);
      } catch (err) {
        setError(errorText(lang, (err as CommandError).reason ?? null, (err as Error).message));
      }
      setBusy(false);
    }}>
      <h2>{t.joinTitle}</h2>
      <p>{withCode ? t.joinText : arrival?.status === 'declined' && !busy ? t.declined : t.askText}</p>
      <div className="join-fields">
      {!tableId && (
        <label className="field">{t.tableName}
          <input value={label} maxLength={8} required autoComplete="off" autoCapitalize="characters" placeholder={t.tableHint} onChange={(e) => setLabel(e.target.value)} />
        </label>
      )}
      {withCode ? (
        <label className="field">{t.code}
          <input className="code" value={code} inputMode="numeric" autoComplete="off" pattern="[0-9]{6}" maxLength={6} required
            placeholder="000000" onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} />
        </label>
      ) : (
        <div className="field"><span>{t.guests}</span><Stepper value={covers} max={50} onChange={setCovers} labels={[t.guests, t.fewer, t.another]} /></div>
      )}
        <button className="primary" disabled={busy}>{busy ? t.sending : withCode ? t.join : t.start}</button>
      </div>
      <button type="button" className="quiet" onClick={() => { setWithCode(!withCode); setError(''); }}>{withCode ? t.noCode : t.haveCode}</button>
      <p role="alert" className={error ? 'notice bad' : ''}>{error}</p>
    </form>
  );
}
