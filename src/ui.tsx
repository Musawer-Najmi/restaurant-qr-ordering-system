import { X } from 'lucide-react';
import { useEffect, useId, useRef, type ReactNode } from 'react';

/** A table label, coloured by the state of the table. */
export const Tile = ({ label, state = 'available' }: { label: string; state?: string }) => <span className={`tag st-${state}`}>{label}</span>;

/** Native modal dialog: focus trap, Escape and backdrop come from the browser. */
export function Dialog({ title, onClose, children, closeLabel = 'Close', wide = false }: {
  title: ReactNode; onClose: () => void; children: ReactNode; closeLabel?: string; wide?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const id = useId();
  useEffect(() => {
    const d = ref.current!;
    if (!d.open) d.showModal();
    return () => d.close();
  }, []);
  return (
    <dialog ref={ref} className={wide ? 'wide' : ''} aria-labelledby={id}
      onCancel={(e) => { if (e.target === ref.current) { e.preventDefault(); onClose(); } }}
      onClick={(e) => { if (e.target === ref.current) onClose(); }}>
      <div className="dialog-body">
        <header className="dialog-head">
          <h2 id={id}>{title}</h2>
          <button type="button" className="quiet icon" aria-label={closeLabel} title={closeLabel} onClick={onClose}><X size={20} /></button>
        </header>
        {children}
      </div>
    </dialog>
  );
}

export function Stepper({ value, min = 1, max, onChange, labels }: {
  value: number; min?: number; max: number; onChange: (n: number) => void; labels: [string, string, string];
}) {
  return (
    <div className="stepper" role="group" aria-label={labels[0]}>
      <button type="button" aria-label={labels[1]} disabled={value <= min} onClick={() => onChange(value - 1)}>−</button>
      <output aria-live="polite">{value}</output>
      <button type="button" aria-label={labels[2]} disabled={value >= max} onClick={() => onChange(value + 1)}>+</button>
    </div>
  );
}
