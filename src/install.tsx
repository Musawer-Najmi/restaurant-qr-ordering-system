import { useSyncExternalStore } from 'react';

type InstallEvent = Event & { prompt: () => Promise<unknown> };
let offer: InstallEvent | null = null;
const listeners = new Set<() => void>();
const set = (e: InstallEvent | null) => { offer = e; listeners.forEach((l) => l()); };
// The browser offers this once, early, so it is caught before any screen renders.
addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); set(e as InstallEvent); });
addEventListener('appinstalled', () => set(null));

const isIos = /iPhone|iPad/.test(navigator.userAgent);
const installed = matchMedia('(display-mode: standalone)').matches;

/** Shown only where the app can be installed. iPhones have no install prompt, so they get the steps. */
export function Install({ label, iosHint }: { label: string; iosHint: string }) {
  const ready = useSyncExternalStore((l) => { listeners.add(l); return () => listeners.delete(l); }, () => offer);
  if (installed) return null;
  if (ready) return <button type="button" onClick={() => { void ready.prompt(); set(null); }}>{label}</button>;
  return isIos ? <p className="muted">{iosHint}</p> : null;
}
