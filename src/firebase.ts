import { initializeApp } from 'firebase/app';
import { initializeAppCheck, ReCaptchaEnterpriseProvider } from 'firebase/app-check';
import { connectAuthEmulator, getAuth } from 'firebase/auth';
import { connectFirestoreEmulator, getFirestore } from 'firebase/firestore';
import { connectFunctionsEmulator, getFunctions, httpsCallable } from 'firebase/functions';
import { REGION } from '../functions/src/shared';

const env = import.meta.env;
const live = !!env.VITE_FIREBASE_PROJECT_ID;
const app = initializeApp(live ? {
  apiKey: env.VITE_FIREBASE_API_KEY,
  authDomain: env.VITE_FIREBASE_AUTH_DOMAIN,
  projectId: env.VITE_FIREBASE_PROJECT_ID,
  appId: env.VITE_FIREBASE_APP_ID,
} : { projectId: 'demo-venue', apiKey: 'demo' });

if (live && env.VITE_APP_CHECK_KEY) {
  initializeAppCheck(app, {
    provider: new ReCaptchaEnterpriseProvider(env.VITE_APP_CHECK_KEY), isTokenAutoRefreshEnabled: true,
  });
}
export const auth = getAuth(app);
// Default in-memory cache: private bills are never written to a shared tablet's disk.
export const db = getFirestore(app);
const functions = getFunctions(app, REGION);
if (!live) {
  const host = location.hostname;
  connectAuthEmulator(auth, `http://${host}:9099`, { disableWarnings: true });
  connectFirestoreEmulator(db, host, 8080);
  connectFunctionsEmulator(functions, host, 5001);
}

/** crypto.randomUUID is missing on plain http, which is how phones reach a dev server. */
export const newId = () =>
  Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('');

const callable = httpsCallable(functions, 'command', { timeout: 20_000 });

export class CommandError extends Error {
  /** `reason` is null when no answer arrived, so the outcome is unknown. */
  constructor(public reason: string | null, message: string) { super(message); }
}

export async function run<T = Record<string, unknown>>(op: string, args: object = {}, id = newId()): Promise<T> {
  try {
    return (await callable({ op, id, args })).data as T;
  } catch (e) {
    const { details, message } = e as { details?: { reason?: string }; message: string };
    // The SDK appends the HTTP status to the server's text.
    throw new CommandError(details?.reason ?? null, message.replace(/\s*\[\d+\]$/, ''));
  }
}
