import {
  browserSessionPersistence, onAuthStateChanged, setPersistence, signInWithEmailAndPassword, signOut, type User,
} from 'firebase/auth';
import { Armchair, ChefHat, ClipboardList, LayoutGrid, LogOut, Receipt, Settings, Wifi, WifiOff, type LucideIcon } from 'lucide-react';
import { useEffect, useState } from 'react';
import { TIME_ZONE, type Role } from '../../functions/src/shared';
import { auth } from '../firebase';
import { useDoc, useNow, useOnline, type MemberDoc } from '../lib';
import { Install } from '../install';
import { go } from '../path';
import { Admin } from './Admin';
import { Cashier } from './Cashier';
import { Floor } from './Floor';
import { Station } from './Station';

const SPACES: { role: Role; path: string; name: string; Icon: LucideIcon }[] = [
  { role: 'waiter', path: '/floor', name: 'My tables', Icon: ClipboardList },
  { role: 'host', path: '/host', name: 'Seating', Icon: Armchair },
  { role: 'lead', path: '/lead', name: 'Whole hall', Icon: LayoutGrid },
  { role: 'station', path: '/station', name: 'Station', Icon: ChefHat },
  { role: 'cashier', path: '/cashier', name: 'Cashier', Icon: Receipt },
  { role: 'admin', path: '/admin', name: 'Admin', Icon: Settings },
];
const IDLE_MS = 15 * 60_000;
const VENUE_NAME = import.meta.env.VITE_VENUE_NAME;

const Clock = () => <time>{new Date(useNow()).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: TIME_ZONE })}</time>;
const SignOut = () => <button className="out" aria-label="Sign out" onClick={() => signOut(auth)}><LogOut size={18} /><span>Sign out</span></button>;

export default function Staff({ path }: { path: string }) {
  const [user, setUser] = useState<User | null>();
  useEffect(() => onAuthStateChanged(auth, setUser), []);
  const staffUser = user && !user.isAnonymous ? user : null;
  const member = useDoc<MemberDoc>(staffUser && `members/${staffUser.uid}`);
  const online = useOnline();
  const spaces = SPACES.filter((s) => member.data?.active && member.data.roles.includes(s.role));
  const space = spaces.find((s) => s.path === path);

  useEffect(() => { document.title = space?.name ?? 'Staff'; document.documentElement.lang = 'en'; }, [space?.name]);
  useEffect(() => {
    if (path === '/staff' && spaces[0]) go(spaces[0].path);
  }, [path, spaces]);

  // Kitchen and drinks screens are watched rather than touched, so they stay open.
  const locks = !!staffUser && space?.role !== 'station';
  useEffect(() => {
    if (!locks) return;
    let last = Date.now();
    const touch = () => { last = Date.now(); };
    const events = ['pointerdown', 'keydown', 'scroll'] as const;
    events.forEach((e) => addEventListener(e, touch, { passive: true, capture: true }));
    const timer = setInterval(() => { if (Date.now() - last > IDLE_MS) void signOut(auth); }, 10_000);
    return () => { clearInterval(timer); events.forEach((e) => removeEventListener(e, touch, { capture: true })); };
  }, [locks]);

  if (user === undefined) return <p className="empty">Loading</p>;
  if (!staffUser) return <SignIn />;
  if (member.data === undefined && !member.error) return <p className="empty">Loading</p>;
  if (!space) {
    return (
      <div className="sign-in">
        <h1>{spaces.length ? 'This screen is not part of your role' : 'No access yet'}</h1>
        <p>{spaces.length ? 'Open one of your own screens.' : 'Ask an admin to give your account a role.'}</p>
        {spaces.map((s) => <button key={s.path} className="primary full" onClick={() => go(s.path)}>{s.name}</button>)}
        <button className="full" onClick={() => signOut(auth)}>Sign out</button>
      </div>
    );
  }
  const me = member.data!;
  const many = spaces.length > 1;
  return (
    <div className={`staff${many ? ' many' : ''}${space.role === 'station' ? ' kds' : ''}`}>
      {many && (
        <aside className="side">
          <p className="brand">{VENUE_NAME || 'Restaurant'}</p>
          <nav aria-label="Workspaces">
            {spaces.map((s) => <button key={s.path} aria-current={s === space ? 'page' : undefined} onClick={() => go(s.path)}><s.Icon size={19} />{s.name}</button>)}
          </nav>
          <p className="who">{me.name}</p>
          <SignOut />
        </aside>
      )}
      <div className="work">
      <header className={many ? 'bar' : 'bar solo'}>
        <h1>{space.name}</h1>
        {online ? <span className="live"><Wifi size={16} />Live</span> : <span className="live off"><WifiOff size={16} />Offline</span>}
        <Clock />
        {!many && <span className="who">{me.name}</span>}
        <SignOut />
      </header>
      {!online && <p className="notice bad" role="alert">No connection. This screen may be out of date. Switch to numbered paper tickets until it returns.</p>}
      {/* The key drops every listener when the workspace changes. */}
      <main key={space.path}>
        {space.role === 'station' ? <Station me={me} />
          : space.role === 'cashier' ? <Cashier me={me} />
            : space.role === 'admin' ? <Admin me={me} />
              : <Floor me={me} role={space.role} />}
      </main>
      </div>
    </div>
  );
}

function SignIn() {
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  return (
    <div className="sign-page">
    <aside><p>{VENUE_NAME || 'Restaurant orders'}</p></aside>
    <form className="sign-in" onSubmit={async (e) => {
      e.preventDefault();
      const form = new FormData(e.currentTarget);
      setBusy(true);
      setError('');
      try {
        await setPersistence(auth, browserSessionPersistence);
        await signInWithEmailAndPassword(auth, String(form.get('email')), String(form.get('password')));
      } catch (err) {
        const code = (err as { code?: string }).code;
        setError(code === 'auth/network-request-failed' ? 'No connection. Try again when you are online.'
          : code === 'auth/too-many-requests' ? 'Too many attempts. Wait a few minutes.'
            : code === 'auth/user-disabled' ? 'This account is turned off. Ask an admin.'
              : 'Email or password is wrong.');
        setBusy(false);
      }
    }}>
      <h1>Staff sign in</h1>
      <label className="field">Email<input name="email" type="email" autoComplete="username" required /></label>
      <label className="field">Password<input name="password" type="password" autoComplete="current-password" required /></label>
      <p role="alert" className={error ? 'notice bad' : ''}>{error}</p>
      <button className="primary full" disabled={busy}>{busy ? 'Signing in' : 'Sign in'}</button>
      <Install label="Install staff app" iosHint="To install: tap Share, then Add to Home Screen." />
      <a href="/">Guest menu</a>
    </form>
    </div>
  );
}
