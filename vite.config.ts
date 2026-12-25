import react from '@vitejs/plugin-react';
import { defineConfig, loadEnv } from 'vite';

export default defineConfig(({ command, mode }) => {
  // Without these values the app talks to local emulators, which must never reach Hosting.
  if (command === 'build' && mode === 'production' && !loadEnv(mode, '.').VITE_FIREBASE_PROJECT_ID) {
    throw new Error('Copy .env.example to .env.production and fill it in. For a local build run: npx vite build --mode rehearsal');
  }
  return { plugins: [react()] };
});
