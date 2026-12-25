import '@fontsource-variable/ibm-plex-sans';
import '@fontsource/ibm-plex-serif/500.css';
import { lazy, StrictMode, Suspense } from 'react';
import { createRoot } from 'react-dom/client';
import './install';
import { Guest } from './guest';
import { usePath } from './path';
import './styles.css';

// Guests never download the staff screens.
const Staff = lazy(() => import('./staff/Staff'));

function App() {
  const path = usePath();
  if (/^\/(staff|floor|host|lead|station|cashier|admin)\/?$/.test(path)) {
    return <Suspense fallback={<p className="empty">Loading</p>}><Staff path={path.replace(/\/$/, '')} /></Suspense>;
  }
  return <Guest tableId={/^\/t\/([\w-]+)/.exec(path)?.[1] ?? null} />;
}

createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>);

if (import.meta.env.PROD) void navigator.serviceWorker?.register('/sw.js');
