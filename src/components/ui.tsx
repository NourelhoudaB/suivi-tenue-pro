import type { ButtonHTMLAttributes, ReactNode } from 'react';
import type { Etape, Priorite, SousStatut, Statut } from '../lib/types';
import {
  PRIORITE_LABELS, SOUS_STATUT_CLASSES, SOUS_STATUT_LABELS, STAGE_LABELS,
  STATUT_CLASSES, STATUT_ICONS, STATUT_LABELS,
} from '../lib/constants';

export function StatusBadge({ status }: { status: Statut }) {
  return (
    <span className={`inline-flex items-center gap-1 rounded border px-2 py-1 text-sm font-semibold ${STATUT_CLASSES[status]}`}>
      <span aria-hidden>{STATUT_ICONS[status]}</span>{STATUT_LABELS[status]}
    </span>
  );
}

export function SousStatutBadge({ s }: { s: SousStatut }) {
  return (
    <span className={`inline-flex items-center rounded border px-2 py-1 text-sm font-semibold ${SOUS_STATUT_CLASSES[s]}`}>
      {SOUS_STATUT_LABELS[s]}
    </span>
  );
}

export function StageTag({ stage }: { stage: Etape }) {
  return <span className="rounded bg-ink px-2 py-1 text-xs font-semibold text-white">{STAGE_LABELS[stage]}</span>;
}

export function PrioTag({ p }: { p: Priorite }) {
  const cls = p === 'haute' ? 'bg-brand text-white' : p === 'normale' ? 'bg-gray-200 text-gray-800' : 'bg-white border border-gray-300 text-gray-500';
  return <span className={`rounded px-2 py-1 text-xs font-semibold ${cls}`}>{PRIORITE_LABELS[p]}</span>;
}

type BtnProps = ButtonHTMLAttributes<HTMLButtonElement> & { variant?: 'primary' | 'ghost' | 'green' | 'orange' | 'danger'; block?: boolean };
export function Btn({ variant = 'primary', block, className = '', ...rest }: BtnProps) {
  const v = {
    primary: 'bg-brand text-white hover:bg-brand-dark',
    ghost: 'bg-white text-ink border border-gray-300 hover:bg-surface',
    green: 'bg-green-600 text-white hover:bg-green-700',
    orange: 'bg-orange-500 text-white hover:bg-orange-600',
    danger: 'bg-white text-brand border-2 border-brand hover:bg-red-50',
  }[variant];
  return (
    <button
      {...rest}
      className={`min-h-[48px] rounded px-4 py-2 font-semibold transition-colors disabled:opacity-40 disabled:cursor-not-allowed ${v} ${block ? 'w-full' : ''} ${className}`}
    />
  );
}

export function Card({ id, children, className = '' }: { id?: string; children: ReactNode; className?: string }) {
  return <div id={id} className={`rounded border border-gray-200 bg-white p-4 shadow-sm ${className}`}>{children}</div>;
}

export function PageTitle({ children, right }: { children: ReactNode; right?: ReactNode }) {
  return (
    <div className="mb-4 flex items-center justify-between gap-2">
      <h1 className="font-serif text-2xl font-bold">{children}</h1>
      {right}
    </div>
  );
}

export function Empty({ text = 'Rien à afficher' }: { text?: string }) {
  return <p className="rounded bg-surface p-6 text-center text-gray-500">{text}</p>;
}

export function Spinner() {
  return <p className="p-6 text-center text-gray-500" role="status">Chargement…</p>;
}

export function Select(props: React.SelectHTMLAttributes<HTMLSelectElement>) {
  return <select {...props} className={`min-h-[48px] rounded border border-gray-300 bg-white px-3 ${props.className ?? ''}`} />;
}

export function Input(props: React.InputHTMLAttributes<HTMLInputElement>) {
  return <input {...props} className={`min-h-[48px] rounded border border-gray-300 bg-white px-3 ${props.className ?? ''}`} />;
}

/** Tique-tique : grande case à cocher Expédié / Non expédié */
export function TiqueTique({ checked, onChange, disabled, pending }: {
  checked: boolean; onChange: (v: boolean) => void; disabled?: boolean; pending?: boolean;
}) {
  return (
    <button
      type="button" role="switch" aria-checked={checked} disabled={disabled}
      onClick={() => onChange(!checked)}
      className={`flex min-h-[48px] min-w-[120px] items-center justify-center gap-2 rounded border-2 px-3 font-semibold transition-colors disabled:opacity-50 ${
        checked ? 'border-green-600 bg-green-600 text-white' : 'border-gray-400 bg-white text-gray-700'}`}
    >
      <span className="text-xl" aria-hidden>{checked ? '✔✔' : '○'}</span>
      <span className="text-sm">{checked ? 'Expédié' : 'Non expédié'}{pending ? ' ⏳' : ''}</span>
    </button>
  );
}

export function Stepper({ value, onChange, min = 0, max = 999 }: { value: number; onChange: (n: number) => void; min?: number; max?: number }) {
  const btn = 'h-14 w-14 rounded border-2 border-brand text-3xl font-bold text-brand active:bg-red-50 disabled:opacity-30';
  return (
    <div className="flex items-center justify-center gap-4">
      <button type="button" className={btn} aria-label="Moins" disabled={value <= min} onClick={() => onChange(value - 1)}>−</button>
      <input
        type="number" inputMode="numeric" value={value} min={min} max={max}
        onChange={(e) => onChange(Math.max(min, Math.min(max, Number(e.target.value) || 0)))}
        className="h-14 w-24 rounded border border-gray-300 text-center text-3xl font-bold" aria-label="Valeur"
      />
      <button type="button" className={btn} aria-label="Plus" disabled={value >= max} onClick={() => onChange(value + 1)}>+</button>
    </div>
  );
}

export function Seg<T extends string>({ value, options, onChange, disabled }: {
  value: T; options: { v: T; label: string; cls?: string }[]; onChange: (v: T) => void; disabled?: boolean;
}) {
  return (
    <div className="flex flex-wrap gap-2">
      {options.map((o) => (
        <button
          key={o.v} type="button" disabled={disabled} onClick={() => onChange(o.v)}
          aria-pressed={o.v === value}
          className={`min-h-[48px] flex-1 rounded border px-3 text-sm font-semibold ${
            o.v === value ? (o.cls ?? 'bg-brand text-white border-brand') : 'bg-white text-gray-700 border-gray-300'} disabled:opacity-50`}
        >{o.label}</button>
      ))}
    </div>
  );
}
