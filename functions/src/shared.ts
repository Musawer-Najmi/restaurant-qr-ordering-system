// Shared by the server and the web app. Keep this file free of imports.

export const REGION = 'europe-west1';
export const VENUE = 'venues/main';
export const TIME_ZONE = 'Europe/Istanbul';

export const LIMITS = {
  linesPerOrder: 20,
  qtyPerLine: 20,
  noteLength: 140,
  devicesPerVisit: 20,
} as const;

/** Suggested alert thresholds from the design, in minutes. */
export const ALERT_MINUTES = { call: 2, ready: 3, noOrder: 8, ticketSlow: 10, ticketLate: 20 } as const;

export const ROLES = ['waiter', 'host', 'lead', 'station', 'cashier', 'admin'] as const;
export type Role = (typeof ROLES)[number];

export type Lang = 'en' | 'tr';
export type Text = Record<Lang, string>;

export const GUEST_CALLS = [
  'waiter', 'water', 'napkins', 'cutlery', 'condiments', 'cleaning', 'takeaway', 'equipment', 'manager',
] as const;
/** `change` is raised by a waiter and asks the lead to correct an accepted order. */
export type CallType = (typeof GUEST_CALLS)[number] | 'change';

export type LineStatus =
  | 'queued' | 'preparing' | 'ready' | 'served' | 'held' | 'unavailable' | 'void';

/** Lines that stop a bill from being frozen. */
export const isOpenLine = (s: LineStatus) => s !== 'served' && s !== 'void';

export type Choice = { id: string; name: Text; delta: number };
export type Option = { id: string; name: Text; required: boolean; choices: Choice[] };

export type MenuItem = {
  id: string;
  category: Text;
  name: Text;
  desc: Text;
  allergens: Text;
  portion: Text;
  /** Kuruş. */
  price: number;
  station: string;
  options: Option[];
  photo: string;
  sort: number;
};
/** The private record. `internal` items never reach the public menu. */
export type CatalogItem = MenuItem & { internal: boolean };

export type OrderLine = {
  id: string;
  itemId: string;
  name: Text;
  options: Text[];
  qty: number;
  unit: number;
  station: string;
  status: LineStatus;
  note: string;
  voidReason?: string;
  /** False while the station still has to confirm it stopped work. */
  voidAck?: boolean;
};

export type OrderInput = {
  itemId: string;
  options: Record<string, string>;
  qty: number;
  note: string;
  /** The price the person saw. The server never charges it, only compares it. */
  expectedUnit: number;
};

export const lineTotal = (l: { qty: number; unit: number; status: LineStatus }) =>
  l.status === 'void' ? 0 : l.qty * l.unit;

export const sumLines = (lines: { qty: number; unit: number; status: LineStatus }[]) =>
  lines.reduce((sum, l) => sum + lineTotal(l), 0);

/** Unit price with options, or null when the selection does not fit the item. */
export function priceItem(item: MenuItem, selected: Record<string, string>) {
  let unit = item.price;
  const options: Text[] = [];
  const known = new Set(item.options.map((o) => o.id));
  if (Object.keys(selected).some((id) => !known.has(id))) return null;
  for (const option of item.options) {
    const choiceId = selected[option.id];
    if (!choiceId) {
      if (option.required) return null;
      continue;
    }
    const choice = option.choices.find((c) => c.id === choiceId);
    if (!choice) return null;
    unit += choice.delta;
    options.push(choice.name);
  }
  return { unit, options };
}

/** Calendar day in the venue's time zone, as YYYY-MM-DD. */
export const venueDay = (d: Date) => d.toLocaleDateString('en-CA', { timeZone: TIME_ZONE });
