import { collection, doc, onSnapshot, query, type QueryConstraint, type Timestamp } from 'firebase/firestore';
import { useEffect, useState, useSyncExternalStore } from 'react';
import {
  TIME_ZONE, VENUE, type CallType, type Lang, type LineStatus, type MenuItem, type OrderLine, type Role,
} from '../functions/src/shared';
import { db } from './firebase';

export type TableDoc = {
  id: string; label: string; section: string; type: 'dining' | 'game';
  state: 'available' | 'occupied' | 'bill_requested' | 'at_cashier' | 'cleaning';
  sessionId: string | null; covers: number; waiterId: string | null; waiterName: string; total: number;
  openedAt: Timestamp | null; lastOrderAt: Timestamp | null; ready: number; readySince: Timestamp | null; issues: number;
};
export type SessionDoc = {
  id: string; tableId: string; tableLabel: string; state: 'open' | 'bill_requested' | 'at_cashier' | 'closed';
  code: string; covers: number; waiterId: string; waiterName: string; total: number; revision: number;
  openedAt: Timestamp; billRequestedAt: Timestamp | null; billId: string | null; claimedBy: string | null; claimedName: string;
};
export type OrderDoc = {
  id: string; sessionId: string; round: number; source: 'guest' | 'staff'; byName: string; placedAt: Timestamp; lines: OrderLine[];
};
export type TicketDoc = {
  id: string; orderId: string; station: string; tableLabel: string; round: number; repeat: boolean;
  createdAt: Timestamp; readyAt: Timestamp | null; lines: OrderLine[];
};
export type RequestDoc = {
  id: string; sessionId: string; tableId: string; tableLabel: string; type: CallType; detail: string;
  status: 'open' | 'accepted' | 'done'; ownerName: string; openedAt: Timestamp; acceptedAt: Timestamp | null;
};
/** A walk-in waiting for staff. The id is the guest's own account. */
export type ArrivalDoc = {
  id: string; tableId: string; tableLabel: string; covers: number; status: 'waiting' | 'accepted' | 'declined';
  sessionId: string | null; askedAt: Timestamp;
};
export type BillLine = {
  orderId: string; id: string; round: number; name: MenuItem['name']; options: MenuItem['name'][];
  qty: number; unit: number; status: LineStatus; placedAt: Timestamp; source: string;
};
export type BillDoc = {
  id: string; ref: string; tableLabel: string; revision: number; amount: number; lines: BillLine[];
  status: 'frozen' | 'hold' | 'withdrawn' | 'settled'; covers: number; openedAt: Timestamp; guestRounds: number; staffRounds: number;
  cashierName: string; externalRef: string | null; closedAt: Timestamp | null; note: string;
};
export type AdjustmentDoc = { id: string; billRef: string; amount: number; reason: string; externalRef: string; byName: string };
export type MemberDoc = { id: string; name: string; email?: string; active: boolean; roles: Role[]; stations: string[] };
export type MenuDoc = { version: number; items: MenuItem[] };

type Snap<T> = { data?: T; error?: string };

/** Live document. `data` is undefined while loading and null when it does not exist. */
export function useDoc<T>(path: string | null): Snap<T | null> {
  const [state, set] = useState<Snap<T | null> & { path: string | null }>({ path: null });
  useEffect(() => {
    if (!path) return;
    return onSnapshot(doc(db, `${VENUE}/${path}`),
      (s) => set({ path, data: s.exists() ? ({ id: s.id, ...s.data() } as T) : null }),
      (e) => set({ path, error: e.code }));
  }, [path]);
  // Never hand out the previous document while a new path is loading.
  return state.path === path ? state : {};
}

/** Live query. `key` must change whenever the constraints do; null turns it off. */
export function useList<T>(name: string, key: string | null, ...constraints: QueryConstraint[]): Snap<T[]> {
  const [state, set] = useState<Snap<T[]> & { key: string | null }>({ key: null });
  const full = key === null ? null : `${name}|${key}`;
  useEffect(() => {
    if (full === null) return;
    return onSnapshot(query(collection(db, `${VENUE}/${name}`), ...constraints),
      (s) => set({ key: full, data: s.docs.map((d) => ({ id: d.id, ...d.data() }) as T) }),
      (e) => set({ key: full, error: e.code }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [full]);
  return state.key === full ? state : {};
}

export function useMenu() {
  const menu = useDoc<MenuDoc>('menu/current');
  const stock = useDoc<{ unavailable: Record<string, true> }>('menu/availability');
  return { items: menu.data?.items, soldOut: stock.data?.unavailable ?? {}, missing: menu.data === null || !!menu.error };
}

const watchNetwork = (cb: () => void) => {
  addEventListener('online', cb);
  addEventListener('offline', cb);
  return () => { removeEventListener('online', cb); removeEventListener('offline', cb); };
};
export const useOnline = () => useSyncExternalStore(watchNetwork, () => navigator.onLine);

/** Re-renders on a timer so ages stay current without any Firestore writes. */
export function useNow(every = 15_000) {
  const [now, set] = useState(Date.now);
  useEffect(() => {
    const t = setInterval(() => set(Date.now()), every);
    return () => clearInterval(t);
  }, [every]);
  return now;
}

const formats = Object.fromEntries((['en', 'tr'] as const).map((lang) => [lang,
  new Intl.NumberFormat(lang === 'tr' ? 'tr-TR' : 'en-US', { style: 'currency', currency: 'TRY', currencyDisplay: 'narrowSymbol' }),
])) as Record<Lang, Intl.NumberFormat>;
export const money = (kurus: number, lang: Lang = 'en') => formats[lang].format(kurus / 100);

/** Parses "375", "375.5" or "375,50" to kuruş. Returns null for anything else. */
export function parseMoney(text: string): number | null {
  const m = /^\s*(-?)(\d{1,7})(?:[.,](\d{1,2}))?\s*$/.exec(text);
  if (!m) return null;
  return (m[1] ? -1 : 1) * (Number(m[2]) * 100 + Number((m[3] ?? '').padEnd(2, '0')));
}

export const clock = (t: Timestamp) =>
  t.toDate().toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: TIME_ZONE });
export const minutesSince = (t: Timestamp | null, now: number) => (t ? Math.max(0, Math.floor((now - t.toMillis()) / 60_000)) : 0);
export const duration = (min: number) => (min < 60 ? `${min} min` : `${Math.floor(min / 60)} h ${min % 60} min`);

/** Folds Turkish and accented letters, so "cay", "ÇAY" and "çay" all match. */
export const fold = (s: string) =>
  s.toLocaleLowerCase('tr').replaceAll('ı', 'i').normalize('NFD').replace(/\p{M}/gu, '');
