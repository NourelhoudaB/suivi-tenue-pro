import { useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '../lib/supabase';
import { useProfiles } from '../lib/queries';
import { useAuth } from '../lib/auth';
import { updateRow } from '../lib/offline';
import type { Etape, Histo, Ordre, Priorite, Statut } from '../lib/types';
import { Btn, Empty, Input, PageTitle, Select, Seg, Spinner } from '../components/ui';
import { ORDRE_SELECT } from '../components/Ordre';
import { useToast } from '../components/Toast';
import { PRIORITE_LABELS, STAGES, STAGE_LABELS, STATUT_CLASSES, STATUT_LABELS } from '../lib/constants';
import { formatDate, formatDateTime, isLate } from '../lib/format';

function History({ id }: { id: string }) {
  const { data: profils } = useProfiles();
  const { data, isLoading } = useQuery({
    queryKey: ['ordres', 'histo', id],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('historique')
        .select('*')
        .eq('ordre_id', id)
        .order('created_at', { ascending: false })
        .limit(20);
      if (error) throw error;
      return data as Histo[];
    },
  });
  if (isLoading) return <Spinner />;
  if (!data?.length) return <p className="text-xs text-gray-400">Aucun historique.</p>;
  return (
    <ul className="rounded bg-white p-2 text-xs">
      {data.map((h) => (
        <li key={h.id} className="border-b border-gray-100 py-1 last:border-0">
          <b>{formatDateTime(h.created_at)}</b> · {profils?.find((p) => p.id === h.user_id)?.full_name ?? 'système'} · {h.action}
          {h.ancienne_valeur !== null || h.nouvelle_valeur !== null ? <> : <strong>{h.ancienne_valeur ?? '∅'} → {h.nouvelle_valeur ?? '∅'}</strong></> : null}
          {h.motif ? <span className="ml-1 text-gray-600">— Motif : <em>{h.motif}</em></span> : null}
        </li>
      ))}
    </ul>
  );
}

function OrdreRow({ o, open, onToggle }: { o: Ordre; open: boolean; onToggle: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const { hasAnyRole } = useAuth();
  const canEditQty = hasAnyRole(['ordo', 'responsable']);
  const { data: profils } = useProfiles();
  const [showHisto, setShowHisto] = useState(false);
  const [editQtyOpen, setEditQtyOpen] = useState(false);
  const [newQty, setNewQty] = useState(String(o.quantite));
  const [qtyMotif, setQtyMotif] = useState('');
  const [savingQty, setSavingQty] = useState(false);

  const team = profils?.filter((p) => p.role === o.stage && p.actif) ?? [];
  const late = isLate(o.due_date) && o.status !== 'termine';

  const patch = async (p: Record<string, unknown>) => {
    try {
      await updateRow('ordres_production', o.id, p);
      qc.invalidateQueries({ queryKey: ['ordres'] });
      qc.invalidateQueries({ queryKey: ['file_coupe'] });
      toast('Mis à jour ✔', 'ok');
    } catch (e) {
      toast((e as Error).message, 'err');
    }
  };

  const saveQuantity = async () => {
    const q = parseInt(newQty, 10);
    if (!Number.isFinite(q) || q <= 0) return toast('Indiquez une quantité valide (> 0)', 'err');
    if (!qtyMotif.trim()) return toast('Indiquez le motif de la modification', 'err');
    setSavingQty(true);
    try {
      const { error } = await supabase.rpc('modifier_quantite_ordre', {
        p_ordre_id: o.id,
        p_nouvelle_quantite: q,
        p_motif: qtyMotif.trim(),
      });
      if (error) throw error;
      qc.invalidateQueries({ queryKey: ['ordres'] });
      qc.invalidateQueries({ queryKey: ['ordres', 'histo', o.id] });
      qc.invalidateQueries({ queryKey: ['besoin'] });
      qc.invalidateQueries({ queryKey: ['taches_jour'] });
      qc.invalidateQueries({ queryKey: ['notifications'] });
      setEditQtyOpen(false);
      setQtyMotif('');
      setShowHisto(true);
      toast(`Quantité modifiée (${o.quantite} → ${q} pcs), besoin recalculé et services informés ✔`, 'ok');
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Erreur modification quantité', 'err');
    } finally {
      setSavingQty(false);
    }
  };

  return (
    <div className={`rounded border bg-white ${late ? 'border-l-4 border-brand' : 'border-gray-200'}`}>
      <button type="button" onClick={onToggle} className="flex w-full items-center justify-between gap-2 p-3 text-left">
        <div className="min-w-0 flex-1">
          <div className="truncate font-semibold text-ink">
            {o.modeles?.nom || o.modeles?.code} <span className="font-normal text-gray-500">· {o.quantite} pcs</span>
          </div>
          <div className="truncate text-xs text-gray-500">
            {o.commandes?.clients?.nom ?? '—'} · {o.numero}
            {o.due_date ? ` · ${formatDate(o.due_date)}` : ''}
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          <span className="rounded bg-ink px-2 py-0.5 text-[11px] font-semibold text-white">{STAGE_LABELS[o.stage]}</span>
          <span className={`rounded border px-2 py-0.5 text-[11px] font-semibold ${STATUT_CLASSES[o.status]}`}>
            {STATUT_LABELS[o.status]}
          </span>
        </div>
      </button>

      {open && (
        <div className="flex flex-col gap-2.5 border-t border-gray-100 bg-surface/60 px-3 py-3 text-xs">
          <div className="grid grid-cols-2 gap-2">
            <label className="text-gray-600">
              Assigné à
              <Select
                className="mt-0.5 !min-h-[42px] w-full text-xs"
                value={o.assigned_to ?? ''}
                onChange={(e) => patch({ assigned_to: e.target.value || null })}
                disabled={o.status === 'termine' && o.stage === 'semi_fini'}
              >
                <option value="">Non assigné</option>
                {team.map((p) => <option key={p.id} value={p.id}>{p.full_name}</option>)}
              </Select>
            </label>
            <label className={late ? 'text-brand' : 'text-gray-600'}>
              Échéance
              <Input
                type="date"
                className="mt-0.5 !min-h-[42px] w-full text-xs"
                value={o.due_date ?? ''}
                onChange={(e) => patch({ due_date: e.target.value || null })}
              />
            </label>
          </div>

          <Seg
            value={o.priority}
            onChange={(p: Priorite) => patch({ priority: p })}
            options={(Object.keys(PRIORITE_LABELS) as Priorite[]).map((p) => ({ v: p, label: PRIORITE_LABELS[p] }))}
          />

          {/* Modification de la quantité (Ordo / Responsable uniquement) */}
          {canEditQty && (
            <div className="rounded-lg border border-gray-200 bg-white p-2.5">
              {!editQtyOpen ? (
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span>Quantité actuelle : <strong className="text-ink">{o.quantite} pcs</strong></span>
                  <button
                    type="button"
                    onClick={() => {
                      setNewQty(String(o.quantite));
                      setQtyMotif('');
                      setEditQtyOpen(true);
                    }}
                    className="min-h-[34px] rounded border border-brand bg-red-50 px-2.5 text-xs font-bold text-brand hover:bg-brand hover:text-white"
                  >
                    ✏️ Modifier la quantité
                  </button>
                </div>
              ) : (
                <div className="flex flex-col gap-2">
                  <div className="font-bold text-ink">Modifier la quantité de l&apos;ordre ({o.numero})</div>
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                    <Input
                      type="number"
                      min={1}
                      value={newQty}
                      onChange={(e) => setNewQty(e.target.value)}
                      placeholder="Nouvelle qté"
                      className="!min-h-[38px] text-xs font-bold"
                    />
                    <Input
                      value={qtyMotif}
                      onChange={(e) => setQtyMotif(e.target.value)}
                      placeholder="Motif obligatoire (ex. ajout client)…"
                      className="!min-h-[38px] text-xs sm:col-span-2"
                    />
                  </div>
                  <div className="flex justify-end gap-2">
                    <Btn type="button" variant="ghost" onClick={() => setEditQtyOpen(false)} className="!min-h-[36px] text-xs">
                      Annuler
                    </Btn>
                    <Btn type="button" variant="green" disabled={savingQty || !qtyMotif.trim()} onClick={saveQuantity} className="!min-h-[36px] text-xs">
                      {savingQty ? 'Enregistrement…' : '✔ Valider & recalculer'}
                    </Btn>
                  </div>
                </div>
              )}
            </div>
          )}

          <button
            type="button"
            onClick={() => setShowHisto((v) => !v)}
            className="w-fit font-semibold text-gray-600 underline"
          >
            {showHisto ? '▾ Masquer l\'historique' : '▸ Voir l\'historique'}
          </button>
          {showHisto && <History id={o.id} />}
        </div>
      )}
    </div>
  );
}

export default function Ordres() {
  const [stage, setStage] = useState<'' | Etape>('');
  const [statut, setStatut] = useState<'' | Statut>('');
  const [q, setQ] = useState('');
  const [expandedId, setExpandedId] = useState<string | null>(null);

  const { data = [], isLoading } = useQuery({
    queryKey: ['ordres', 'tous'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('ordres_production')
        .select(ORDRE_SELECT)
        .order('numero', { ascending: true });
      if (error) throw error;
      return data as unknown as Ordre[];
    },
  });

  const list = useMemo(() => {
    const query = q.trim().toLowerCase();
    return data.filter((o) =>
      (!stage || o.stage === stage) &&
      (!statut || o.status === statut) &&
      (!query || `${o.numero} ${o.commandes?.reference ?? ''} ${o.commandes?.clients?.nom ?? ''} ${o.modeles?.nom ?? ''} ${o.modeles?.code ?? ''}`.toLowerCase().includes(query)),
    );
  }, [data, stage, statut, q]);

  return (
    <div className="flex flex-col gap-3">
      <PageTitle right={<span className="text-xs font-semibold text-gray-500">{list.length} ordre(s)</span>}>
        Suivi des ordres
      </PageTitle>

      {/* Recherche + statut sur 1 ligne */}
      <div className="flex gap-2">
        <Input
          type="search"
          placeholder="Rechercher client, modèle, OP…"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          className="!min-h-[42px] flex-1 text-sm"
          aria-label="Rechercher"
        />
        <Select
          value={statut}
          onChange={(e) => setStatut(e.target.value as '' | Statut)}
          className="!min-h-[42px] text-xs"
          aria-label="Statut"
        >
          <option value="">Tous</option>
          {(Object.keys(STATUT_LABELS) as Statut[]).map((s) => (
            <option key={s} value={s}>{STATUT_LABELS[s]}</option>
          ))}
        </Select>
      </div>

      {/* Onglets compacts par étape */}
      <div className="flex gap-1.5 overflow-x-auto pb-1">
        <button
          type="button"
          onClick={() => setStage('')}
          className={`min-h-[38px] shrink-0 rounded-full border px-3 text-xs font-semibold ${stage === '' ? 'border-brand bg-brand text-white' : 'border-gray-200 bg-white text-ink'}`}
        >
          Toutes ({data.length})
        </button>
        {STAGES.map((s) => {
          const cnt = data.filter((o) => o.stage === s).length;
          return (
            <button
              key={s}
              type="button"
              onClick={() => setStage(s)}
              className={`min-h-[38px] shrink-0 rounded-full border px-3 text-xs font-semibold ${stage === s ? 'border-brand bg-brand text-white' : 'border-gray-200 bg-white text-ink'}`}
            >
              {STAGE_LABELS[s]} ({cnt})
            </button>
          );
        })}
      </div>

      {/* Liste compacte (1 tap pour déplier les actions) */}
      {isLoading ? (
        <Spinner />
      ) : list.length === 0 ? (
        <Empty text="Aucun ordre trouvé." />
      ) : (
        <div className="flex flex-col gap-2">
          {list.map((o) => (
            <OrdreRow
              key={o.id}
              o={o}
              open={expandedId === o.id}
              onToggle={() => setExpandedId(expandedId === o.id ? null : o.id)}
            />
          ))}
        </div>
      )}
    </div>
  );
}
