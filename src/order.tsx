// Menu browsing and the cart, shared by guests and waiters.
import { useEffect, useRef, useState } from 'react';
import { LIMITS, priceItem, type Lang, type MenuItem, type OrderInput } from '../functions/src/shared';
import { CommandError, newId, run } from './firebase';
import { errorText, strings } from './i18n';
import { fold, money, useOnline } from './lib';
import { Dialog, Stepper } from './ui';

type Pending = { id: string; lines: OrderInput[] };
type CartLine = OrderInput & { key: string };
type SoldOut = Record<string, true>;

export function useCart(sessionId: string | null, items: MenuItem[] | undefined, soldOut: SoldOut, onSent: (how: 'sent' | 'arrived') => void) {
  const [lines, setLines] = useState<CartLine[]>([]);
  const [pending, setPending] = useState<Pending | null>(null);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<CommandError | null>(null);
  const online = useOnline();
  const busy = useRef(false);
  const slot = `pending:${sessionId}`;

  const settle = (how: 'sent' | 'arrived') => {
    sessionStorage.removeItem(slot);
    setPending(null);
    setLines([]);
    setError(null);
    onSent(how);
  };

  // A reload during a submission leaves its id behind. Look that id up before anything is sent again.
  useEffect(() => {
    setLines([]);
    setPending(null);
    setError(null);
    const saved = sessionId && sessionStorage.getItem(slot);
    if (!saved) return;
    const p = JSON.parse(saved) as Pending;
    setPending(p);
    setLines(p.lines.map((l) => ({ ...l, key: newId() })));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sessionId]);
  useEffect(() => {
    if (!pending || !online || busy.current) return;
    let live = true;
    run<{ found: boolean }>('checkCommand', {}, pending.id).then((r) => { if (live && r.found) settle('arrived'); }, () => {});
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pending, online]);

  const checked = lines.map((l) => {
    const item = items?.find((i) => i.id === l.itemId);
    const priced = item && priceItem(item, l.options);
    const problem = !items ? null : !item || soldOut[l.itemId] ? 'gone' as const
      : !priced ? 'options' as const : priced.unit !== l.expectedUnit ? 'price' as const : null;
    return { ...l, item, unit: priced ? priced.unit : l.expectedUnit, choices: priced ? priced.options : [], problem };
  });

  const submit = async () => {
    if (busy.current || !sessionId || !lines.length) return;
    busy.current = true;
    setSending(true);
    setError(null);
    // An unanswered order keeps its id and contents, so sending it again cannot create a second round.
    const p = pending ?? { id: newId(), lines: lines.map(({ key: _key, ...l }) => l) };
    sessionStorage.setItem(slot, JSON.stringify(p));
    try {
      await run('submitOrder', { sessionId, lines: p.lines }, p.id);
      settle('sent');
    } catch (e) {
      const err = e as CommandError;
      if (err.reason) sessionStorage.removeItem(slot);
      setPending(err.reason ? null : p);
      setError(err.reason ? err : new CommandError('unknown', err.message));
    } finally {
      busy.current = false;
      setSending(false);
    }
  };

  return {
    lines: checked, sending, error, submit, online,
    locked: sending || !!pending, unanswered: !!pending,
    count: lines.reduce((n, l) => n + l.qty, 0),
    total: checked.reduce((n, l) => n + l.qty * l.unit, 0),
    add: (l: OrderInput) => setLines((all) => {
      const same = all.find((x) => x.itemId === l.itemId && x.note === l.note && x.expectedUnit === l.expectedUnit
        && JSON.stringify(x.options) === JSON.stringify(l.options) && x.qty + l.qty <= LIMITS.qtyPerLine);
      if (same) return all.map((x) => (x === same ? { ...x, qty: x.qty + l.qty } : x));
      return all.length < LIMITS.linesPerOrder ? [...all, { ...l, key: newId() }] : all;
    }),
    setQty: (key: string, qty: number) => setLines((all) => all.map((x) => (x.key === key ? { ...x, qty } : x))),
    remove: (key: string) => setLines((all) => all.filter((x) => x.key !== key)),
    acceptPrices: () => {
      setError(null);
      setLines((all) => all.map((x) => ({ ...x, expectedUnit: checked.find((c) => c.key === x.key)?.unit ?? x.expectedUnit })));
    },
  };
}
export type Cart = ReturnType<typeof useCart>;

export function MenuList({ items, soldOut, lang, onPick }: {
  items: MenuItem[]; soldOut: SoldOut; lang: Lang; onPick: (i: MenuItem) => void;
}) {
  const t = strings[lang];
  const [search, setSearch] = useState('');
  const [only, setOnly] = useState('');
  const q = fold(search.trim());
  const categories = [...new Map(items.map((i) => [i.category.en, i.category])).values()];
  const shown = items.filter((i) => (!only || i.category.en === only) && (!q || fold(`${i.name.en} ${i.name.tr} ${i.desc[lang]}`).includes(q)));
  return (
    <div className="menu">
      <nav className="menu-rail" aria-label={t.categories}>
        {[null, ...categories].map((c) => (
          <button key={c?.en ?? ''} type="button" aria-pressed={only === (c?.en ?? '')} onClick={() => setOnly(c?.en ?? '')}>{c ? c[lang] : t.allCategories}</button>
        ))}
      </nav>
      <div className="menu-tools">
        <input type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder={t.search} aria-label={t.search} />
        <select value={only} onChange={(e) => setOnly(e.target.value)} aria-label={t.categories}>
          <option value="">{t.allCategories}</option>{categories.map((c) => <option key={c.en} value={c.en}>{c[lang]}</option>)}
        </select>
      </div>
      {!shown.length && <p className="empty">{t.noMatch}</p>}
      {categories.filter((c) => shown.some((i) => i.category.en === c.en)).map((c) => (
        <section key={c.en}>
          <h2>{c[lang]}</h2>
          <ul>
            {shown.filter((i) => i.category.en === c.en).map((i) => (
              <li key={i.id}>
                <button type="button" className="dish" data-out={soldOut[i.id]} onClick={() => onPick(i)}>
                  {i.photo && <img src={i.photo} alt="" loading="lazy" width="800" height="600" />}
                  <span className="dish-text">
                    <strong>{i.name[lang]}</strong>
                    {i.desc[lang] && <span>{i.desc[lang]}</span>}
                    {i.portion[lang] && <span>{i.portion[lang]}</span>}
                  </span>
                  <span className="price">{soldOut[i.id] ? t.soldOut : money(i.price, lang)}</span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}

export function ItemDialog({ item, soldOut, lang, onClose, onAdd, onStart }: {
  item: MenuItem; soldOut: boolean; lang: Lang; onClose: () => void;
  /** Absent for visitors who have not joined a table. */
  onAdd?: (l: OrderInput) => void;
  onStart?: () => void;
}) {
  const t = strings[lang];
  const [options, setOptions] = useState<Record<string, string>>({});
  const [qty, setQty] = useState(1);
  const [note, setNote] = useState('');
  const priced = priceItem(item, options);
  const pick = (id: string, choice: string) => setOptions(({ [id]: _old, ...rest }) => (choice ? { ...rest, [id]: choice } : rest));
  return (
    <Dialog title={item.name[lang]} onClose={onClose} closeLabel={t.close}>
      <form onSubmit={(e) => {
        e.preventDefault();
        if (priced && onAdd) { onAdd({ itemId: item.id, options, qty, note: note.trim(), expectedUnit: priced.unit }); onClose(); }
      }}>
        {item.photo && <img className="dish-photo" src={item.photo} alt="" />}
        {item.desc[lang] && <p>{item.desc[lang]}</p>}
        <dl className="facts">
          {item.portion[lang] && <div><dt>{t.portion}</dt><dd>{item.portion[lang]}</dd></div>}
          <div><dt>{t.allergens}</dt><dd>{item.allergens[lang] || t.allergensUnknown}</dd></div>
        </dl>
        {item.options.map((o) => (
          <fieldset key={o.id}>
            <legend>{o.name[lang]}{o.required && !options[o.id] && <small> {t.required}</small>}</legend>
            {!o.required && (
              <label className="choice"><input type="radio" name={o.id} checked={!options[o.id]} onChange={() => pick(o.id, '')} /><span>{t.none}</span></label>
            )}
            {o.choices.map((c) => (
              <label key={c.id} className="choice">
                <input type="radio" name={o.id} required={o.required} checked={options[o.id] === c.id} onChange={() => pick(o.id, c.id)} />
                <span>{c.name[lang]}</span>{c.delta > 0 && <span className="price">+{money(c.delta, lang)}</span>}
              </label>
            ))}
          </fieldset>
        ))}
        {onAdd && !soldOut && (
          <>
            <label className="field">{t.note}
              <input value={note} maxLength={LIMITS.noteLength} placeholder={t.noteHint} onChange={(e) => setNote(e.target.value)} />
            </label>
            <div className="row">
              <Stepper value={qty} max={LIMITS.qtyPerLine} onChange={setQty} labels={[t.quantity, t.less, t.more]} />
              <button className="primary grow">{t.add}<span>{money((priced?.unit ?? item.price) * qty, lang)}</span></button>
            </div>
          </>
        )}
        {soldOut && <p className="notice warn">{t.soldOut}</p>}
        {onStart && !soldOut && <button type="button" className="primary full" onClick={onStart}>{t.start}</button>}
      </form>
    </Dialog>
  );
}

export function CartDialog({ cart, tableLabel, lang, onClose }: { cart: Cart; tableLabel: string; lang: Lang; onClose: () => void }) {
  const t = strings[lang];
  const stale = cart.lines.some((l) => l.problem);
  return (
    <Dialog title={`${t.cart}, ${tableLabel}`} onClose={onClose} closeLabel={t.close}>
      {cart.unanswered && !cart.sending && <p className="notice warn">{t.unsent}</p>}
      <ul className="lines">
        {cart.lines.map((l) => (
          <li key={l.key}>
            <div className="line-main">
              <strong>{l.item?.name[lang] ?? t.gone}</strong>
              {l.choices.map((o) => <span key={o.en} className="muted">{o[lang]}</span>)}
              {l.note && <span className="muted">“{l.note}”</span>}
              {l.problem === 'price' && <span className="flag">{t.priceWas} {money(l.expectedUnit, lang)}</span>}
              {l.problem === 'gone' && <span className="flag">{t.gone}</span>}
              {l.problem === 'options' && <span className="flag">{t.optionsChanged}</span>}
            </div>
            <span className="price">{money(l.qty * l.unit, lang)}</span>
            {!cart.locked && (
              <div className="line-tools">
                <Stepper value={l.qty} max={LIMITS.qtyPerLine} onChange={(n) => cart.setQty(l.key, n)} labels={[t.quantity, t.less, t.more]} />
                <button type="button" className="quiet" onClick={() => cart.remove(l.key)}>{t.remove}</button>
              </div>
            )}
          </li>
        ))}
      </ul>
      <p className="total"><span>{t.total}</span><strong>{money(cart.total, lang)}</strong></p>
      <div aria-live="assertive">
        {cart.error && <p className="notice bad">{errorText(lang, cart.error.reason, cart.error.message)}</p>}
        {!cart.online && <p className="notice bad">{t.offline}</p>}
      </div>
      {!cart.locked && cart.lines.some((l) => l.problem === 'price')
        ? <button type="button" className="primary full" onClick={cart.acceptPrices}>{t.accept}</button>
        : (
          <button type="button" className="primary full" onClick={cart.submit}
            disabled={cart.sending || !cart.online || !cart.lines.length || (stale && !cart.unanswered)}>
            {cart.sending ? t.sending : cart.unanswered ? t.recheck : t.place}
          </button>
        )}
    </Dialog>
  );
}
