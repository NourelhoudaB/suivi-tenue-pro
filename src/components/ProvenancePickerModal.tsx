import { useEffect, useState } from 'react';
import { formatProvenances, parseProvenances, PROVENANCE_COMMANDE_OPTIONS } from '../lib/constants';
import { Btn, Card } from './ui';

interface ProvenancePickerModalProps {
  open: boolean;
  value: string;
  title?: string;
  onClose: () => void;
  onSave: (value: string) => void;
  saving?: boolean;
}

export function ProvenancePickerModal({
  open,
  value,
  title = 'Provenance de la commande',
  onClose,
  onSave,
  saving = false,
}: ProvenancePickerModalProps) {
  const [selected, setSelected] = useState<string[]>(() => parseProvenances(value));

  useEffect(() => {
    if (open) setSelected(parseProvenances(value));
  }, [open, value]);

  if (!open) return null;

  function toggle(opt: string) {
    setSelected((prev) =>
      prev.includes(opt) ? prev.filter((x) => x !== opt) : [...prev, opt],
    );
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
      onClick={onClose}
    >
      <div className="w-full max-w-md" onClick={(e) => e.stopPropagation()}>
      <Card
        className="flex max-h-[85vh] w-full flex-col gap-3 overflow-y-auto p-4 shadow-2xl"
      >
        <div className="flex items-center justify-between border-b border-gray-200 pb-2.5">
          <div>
            <h3 className="font-serif text-base font-bold text-ink">{title}</h3>
            <p className="text-[11px] text-gray-500">
              Cochez une ou plusieurs provenances pour cette commande.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded border border-gray-200 px-2 py-1 text-xs font-bold text-gray-600 hover:bg-gray-100"
            aria-label="Fermer"
          >
            ✕
          </button>
        </div>

        <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
          {PROVENANCE_COMMANDE_OPTIONS.map((opt) => {
            const checked = selected.includes(opt);
            return (
              <label
                key={opt}
                className={`flex min-h-[42px] cursor-pointer items-center gap-2.5 rounded-lg border px-3 py-2 text-xs font-semibold transition-colors ${
                  checked
                    ? 'border-brand bg-red-50/80 text-brand'
                    : 'border-gray-200 bg-white text-ink hover:border-gray-400'
                }`}
              >
                <input
                  type="checkbox"
                  checked={checked}
                  onChange={() => toggle(opt)}
                  className="h-4 w-4 accent-[#E02027]"
                />
                <span className="leading-snug">{opt}</span>
              </label>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-gray-200 pt-3">
          <button
            type="button"
            disabled={saving || selected.length === 0}
            onClick={() => setSelected([])}
            className="text-xs font-semibold text-gray-500 hover:text-brand disabled:opacity-40"
          >
            Tout décocher
          </button>
          <div className="flex items-center gap-2">
            <Btn type="button" variant="ghost" onClick={onClose} disabled={saving} className="!min-h-[38px] text-xs">
              Annuler
            </Btn>
            <Btn
              type="button"
              disabled={saving}
              onClick={() => onSave(formatProvenances(selected))}
              className="!min-h-[38px] text-xs"
            >
              {saving ? 'Enregistrement…' : `Valider (${selected.length})`}
            </Btn>
          </div>
        </div>
      </Card>
      </div>
    </div>
  );
}
