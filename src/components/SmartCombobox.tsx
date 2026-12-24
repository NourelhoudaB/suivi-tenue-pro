import { useMemo, useState } from 'react';
import { findSimilarOptions, normalizeText, type SmartOption } from '../lib/fuzzyMatch';
import { Input } from './ui';

interface SmartComboboxProps {
  label?: string;
  placeholder: string;
  value: string;
  options: SmartOption[];
  onChangeText: (text: string) => void;
  onSelect: (opt: SmartOption) => void;
  allowCreate?: boolean;
  entityLabel?: string; // ex. "client" ou "article"
  className?: string;
}

/**
 * Liste avec recherche en temps réel + alerte anti-doublon "Voulez-vous dire ... ?"
 * avant toute création d'un nouveau nom.
 */
export function SmartCombobox({
  label,
  placeholder,
  value,
  options,
  onChangeText,
  onSelect,
  allowCreate = true,
  entityLabel = 'élément',
  className = '',
}: SmartComboboxProps) {
  const [open, setOpen] = useState(false);

  const filtered = useMemo(() => {
    const q = normalizeText(value);
    if (!q) return options.slice(0, 60);
    return options
      .filter((o) => normalizeText(`${o.label} ${o.sub ?? ''}`).includes(q))
      .slice(0, 60);
  }, [options, value]);

  const exactMatch = useMemo(() => {
    const q = normalizeText(value);
    if (!q) return false;
    return options.some((o) => normalizeText(o.label) === q);
  }, [options, value]);

  const similarSuggestions = useMemo(
    () => (value.trim().length >= 2 && !exactMatch ? findSimilarOptions(value, options, 3) : []),
    [value, options, exactMatch],
  );

  return (
    <div className={`relative flex flex-col gap-1.5 ${className}`}>
      {label && <label className="block text-xs font-semibold text-gray-700">{label}</label>}
      <div className="flex">
        <Input
          value={value}
          placeholder={placeholder}
          onFocus={() => setOpen(true)}
          onBlur={() => setTimeout(() => setOpen(false), 180)}
          onChange={(e) => {
            onChangeText(e.target.value);
            setOpen(true);
          }}
          className="!min-h-[44px] w-full rounded-r-none text-sm"
        />
        <button
          type="button"
          onMouseDown={(e) => {
            e.preventDefault();
            setOpen((v) => !v);
          }}
          aria-label={`Ouvrir la liste ${label ?? entityLabel}`}
          className="flex min-h-[44px] w-10 shrink-0 items-center justify-center rounded-r border border-l-0 border-gray-300 bg-surface text-xs font-bold text-ink hover:border-brand"
        >
          ▾
        </button>
      </div>

      {/* Suggestion anti-faute "Voulez-vous dire ... ?" avant de créer un nouveau nom */}
      {similarSuggestions.length > 0 && (
        <div className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-950">
          <div className="font-bold">💡 Voulez-vous dire :</div>
          <div className="mt-1.5 flex flex-wrap gap-1.5">
            {similarSuggestions.map((s) => (
              <button
                key={s.id}
                type="button"
                onClick={() => {
                  onSelect(s);
                  setOpen(false);
                }}
                className="min-h-[34px] rounded-full border border-amber-400 bg-white px-3 py-1 text-xs font-bold text-ink shadow-sm hover:border-brand hover:bg-brand hover:text-white"
              >
                ✓ {s.label}
                {s.sub ? <span className="ml-1 font-normal opacity-75">({s.sub})</span> : null}
              </button>
            ))}
          </div>
          {allowCreate && (
            <div className="mt-1.5 text-[11px] text-amber-900">
              Cliquez sur un nom existant ci-dessus pour éviter un doublon, ou continuez pour créer un nouveau {entityLabel}.
            </div>
          )}
        </div>
      )}

      {/* Liste déroulante filtrée */}
      {open && (
        <div className="absolute left-0 right-0 top-[calc(100%+2px)] z-40 max-h-64 overflow-y-auto rounded-lg border border-gray-300 bg-white shadow-xl">
          {filtered.length === 0 ? (
            <div className="px-3 py-2.5 text-xs text-gray-500">
              {value.trim()
                ? allowCreate
                  ? `Aucun ${entityLabel} exact trouvé — « ${value.trim()} » sera créé comme nouveau ${entityLabel}.`
                  : `Aucun ${entityLabel} trouvé.`
                : `Tapez pour rechercher un ${entityLabel}…`}
            </div>
          ) : (
            filtered.map((opt) => (
              <button
                key={opt.id}
                type="button"
                onMouseDown={(e) => {
                  e.preventDefault();
                  onSelect(opt);
                  setOpen(false);
                }}
                className="flex w-full items-center gap-2.5 border-b border-gray-100 px-3 py-2 text-left text-xs hover:bg-surface last:border-0"
              >
                {opt.img && (
                  <img src={opt.img} alt="" className="h-8 w-8 shrink-0 rounded border object-cover" />
                )}
                <div className="min-w-0 flex-1">
                  <div className="truncate font-semibold text-ink">{opt.label}</div>
                  {opt.sub && <div className="truncate text-[11px] text-gray-500">{opt.sub}</div>}
                </div>
                {opt.badge && (
                  <span className="shrink-0 rounded bg-surface px-1.5 py-0.5 text-[10px] font-semibold text-gray-600">
                    {opt.badge}
                  </span>
                )}
              </button>
            ))
          )}
        </div>
      )}
    </div>
  );
}
