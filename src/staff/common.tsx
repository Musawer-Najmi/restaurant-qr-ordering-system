import { useState } from 'react';
import QRCode from 'qrcode';
import { useEffect } from 'react';
import { CommandError, run } from '../firebase';

/** Runs commands one at a time and keeps the last error for display. */
export function useCommand() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const send = async <T = Record<string, unknown>>(op: string, args: object = {}): Promise<T | null> => {
    setBusy(true);
    setError('');
    try {
      return await run<T>(op, args);
    } catch (e) {
      const { reason, message } = e as CommandError;
      setError(reason ? message : 'No answer from the server. Check the current state on screen before you try again.');
      return null;
    } finally {
      setBusy(false);
    }
  };
  return { busy, error, send, note: error ? <p className="notice bad" role="alert">{error}</p> : null };
}

export function Qr({ url, label }: { url: string; label: string }) {
  const [src, setSrc] = useState('');
  useEffect(() => {
    let live = true;
    void QRCode.toString(url, { type: 'svg', margin: 1 }).then((svg) => { if (live) setSrc(`data:image/svg+xml;utf8,${encodeURIComponent(svg)}`); });
    return () => { live = false; };
  }, [url]);
  return src ? <img className="qr" src={src} alt={label} /> : null;
}

/** A refused listener stops for good, so an empty list must never look like a quiet shift. */
export const LoadError = ({ of }: { of: { error?: string }[] }) => (of.some((x) => x.error)
  ? <p className="notice bad" role="alert">Part of this screen could not load, so items may be missing.<button onClick={() => location.reload()}>Reload</button></p> : null);

/** One-field form for reasons, notes and references. */
export function Ask({ label, action, busy, onSubmit, onCancel, danger = false }: {
  label: string; action: string; busy: boolean; onSubmit: (text: string) => void; onCancel: () => void; danger?: boolean;
}) {
  const [text, setText] = useState('');
  return (
    <form className="ask" onSubmit={(e) => { e.preventDefault(); onSubmit(text); }}>
      <label className="field">{label}<input autoFocus required maxLength={140} value={text} onChange={(e) => setText(e.target.value)} /></label>
      <div className="row">
        <button className={danger ? 'danger' : 'primary'} disabled={busy}>{action}</button>
        <button type="button" onClick={onCancel}>Cancel</button>
      </div>
    </form>
  );
}
