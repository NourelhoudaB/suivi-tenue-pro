import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '../lib/supabase';
import { useAuth } from '../lib/auth';
import { shiftDate, todayDateStr } from '../lib/planJour';
import { formatDate } from '../lib/format';
import type { MissionJour } from '../lib/types';
import { Btn, Input, Select } from './ui';
import { useToast } from './Toast';

export function useMissionsJour(date: string) {
  return useQuery({
    queryKey: ['missions_jour', date],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('missions_jour')
        .select('*')
        .eq('date', date)
        .order('statut', { ascending: true })
        .order('priorite_rang', { ascending: true })
        .order('created_at', { ascending: true });
      if (error) return [] as MissionJour[];
      return (data ?? []) as MissionJour[];
    },
  });
}

/** Bandeau compact visible sur TOUS les comptes en haut de l'application dès qu'une Mission du jour est active. */
export function MissionDuJourStrip() {
  const today = todayDateStr();
  const { data: missions = [] } = useMissionsJour(today);
  const [expanded, setExpanded] = useState(false);

  const active = useMemo(() => missions.filter((m) => m.statut === 'en_cours'), [missions]);
  if (active.length === 0) return null;

  const top = active[0];
  return (
    <div className="no-print border-b border-amber-300 bg-amber-50 text-amber-950">
      <div className="mx-auto max-w-4xl px-4 py-1.5 sm:px-6">
        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          className="flex w-full items-center justify-between gap-2 text-left text-xs"
        >
          <div className="flex min-w-0 flex-1 items-center gap-2">
            <span className="shrink-0 rounded bg-brand px-1.5 py-0.5 text-[10px] font-extrabold uppercase text-white">
              🎯 Mission du jour
            </span>
            <span className="truncate font-bold">
              #{top.priorite_rang} {top.commande_ref || 'Commande prioritaire'}
              {top.client_nom ? ` · ${top.client_nom}` : ''}
              {top.objectif ? ` — ${top.objectif}` : ''}
            </span>
            {active.length > 1 && (
              <span className="shrink-0 rounded-full bg-amber-200 px-2 py-0.5 text-[10px] font-extrabold text-amber-950">
                +{active.length - 1} autre{active.length - 1 > 1 ? 's' : ''}
              </span>
            )}
          </div>
          <span className="shrink-0 text-[11px] font-bold text-amber-900">
            {expanded ? '▲' : '▼ Voir tout'}
          </span>
        </button>

        {expanded && (
          <div className="mt-2 flex flex-col gap-1.5 border-t border-amber-200 pb-1 pt-2">
            {active.map((m) => (
              <div
                key={m.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-200 bg-white px-2.5 py-1.5 text-xs"
              >
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="rounded bg-brand px-1.5 py-0.5 text-[10px] font-extrabold text-white">
                    #{m.priorite_rang}
                  </span>
                  <span className="font-mono font-bold text-ink">{m.commande_ref || 'Priorité'}</span>
                  {m.client_nom && <span className="font-semibold text-gray-700">· {m.client_nom}</span>}
                  {m.objectif && <span className="text-gray-700">— {m.objectif}</span>}
                </div>
                {m.created_by_nom && (
                  <span className="text-[10px] text-gray-500">par {m.created_by_nom}</span>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

/** Carte complète Mission du jour : lecture pour TOUS les comptes + gestion pour Ordo & Manager. */
export function MissionDuJourPanel({ initialDate }: { initialDate?: string }) {
  const { profile, hasAnyRole } = useAuth();
  const canManage = hasAnyRole(['ordo', 'responsable']);
  const qc = useQueryClient();
  const toast = useToast();

  const today = todayDateStr();
  const tomorrow = shiftDate(today, 1);
  const [selectedDate, setSelectedDate] = useState(initialDate || today);
  const [showAdd, setShowAdd] = useState(false);
  const [commandeId, setCommandeId] = useState('');
  const [commandeRef, setCommandeRef] = useState('');
  const [clientNom, setClientNom] = useState('');
  const [objectif, setObjectif] = useState('');
  const [rang, setRang] = useState('1');

  const { data: missions = [] } = useMissionsJour(selectedDate);

  const { data: commandes = [] } = useQuery({
    queryKey: ['commandes', 'missions_picker'],
    enabled: canManage && showAdd,
    queryFn: async () => {
      const { data } = await supabase
        .from('commandes')
        .select('id, reference, date_livraison, clients(nom)')
        .neq('statut', 'termine')
        .order('date_livraison', { ascending: true, nullsFirst: false })
        .limit(100);
      return (data ?? []) as unknown as {
        id: string;
        reference: string;
        date_livraison: string | null;
        clients?: { nom: string } | null;
      }[];
    },
  });

  const addMission = useMutation({
    mutationFn: async () => {
      const ref = commandeRef.trim();
      const obj = objectif.trim();
      if (!ref && !obj) throw new Error('Choisissez une commande ou indiquez un objectif prioritaire');
      const nextRang = Math.max(1, parseInt(rang, 10) || (missions.length + 1));
      const { error } = await supabase.from('missions_jour').insert({
        date: selectedDate,
        commande_id: commandeId || null,
        commande_ref: ref,
        client_nom: clientNom.trim(),
        priorite_rang: nextRang,
        objectif: obj || 'Priorité de livraison aujourd\'hui — focus équipe',
        statut: 'en_cours',
        created_by_nom: profile?.full_name ?? '',
      });
      if (error) throw new Error(error.message);
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['missions_jour'] });
      setCommandeId('');
      setCommandeRef('');
      setClientNom('');
      setObjectif('');
      setRang(String(missions.length + 2));
      setShowAdd(false);
      toast('Mission du jour publiée pour toute l\'équipe ✔', 'ok');
    },
    onError: (e: Error) => toast(e.message, 'err'),
  });

  const toggleStatut = useMutation({
    mutationFn: async (m: MissionJour) => {
      const next = m.statut === 'livree' ? 'en_cours' : 'livree';
      const { error } = await supabase.from('missions_jour').update({ statut: next }).eq('id', m.id);
      if (error) throw new Error(error.message);
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['missions_jour'] });
      toast('Statut Mission du jour mis à jour ✔', 'ok');
    },
    onError: (e: Error) => toast(e.message, 'err'),
  });

  const changeRang = useMutation({
    mutationFn: async ({ id, nextRang }: { id: string; nextRang: number }) => {
      const { error } = await supabase
        .from('missions_jour')
        .update({ priorite_rang: Math.max(1, nextRang) })
        .eq('id', id);
      if (error) throw new Error(error.message);
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['missions_jour'] }),
    onError: (e: Error) => toast(e.message, 'err'),
  });

  const deleteMission = useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase.from('missions_jour').delete().eq('id', id);
      if (error) throw new Error(error.message);
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['missions_jour'] });
      toast('Mission supprimée', 'info');
    },
    onError: (e: Error) => toast(e.message, 'err'),
  });

  if (!canManage && missions.length === 0) return null;

  return (
    <section
      aria-label="Mission du jour"
      className="rounded-2xl border-2 border-amber-300 bg-gradient-to-br from-amber-50/90 to-white p-3.5 shadow-sm sm:p-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-brand text-sm text-white">
            🎯
          </span>
          <div>
            <h2 className="font-serif text-base font-extrabold text-ink sm:text-lg">
              Mission du jour — Priorités de livraison
            </h2>
            <p className="text-[11px] text-gray-600">
              Commandes à concentrer et livrer en premier ({formatDate(selectedDate)})
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {canManage && (
            <>
              <button
                type="button"
                onClick={() => setSelectedDate(today)}
                className={`min-h-[32px] rounded-md border px-2.5 text-[11px] font-bold ${
                  selectedDate === today ? 'border-ink bg-ink text-white' : 'border-gray-300 bg-white text-ink'
                }`}
              >
                Aujourd&apos;hui
              </button>
              <button
                type="button"
                onClick={() => setSelectedDate(tomorrow)}
                className={`min-h-[32px] rounded-md border px-2.5 text-[11px] font-bold ${
                  selectedDate === tomorrow ? 'border-blue-700 bg-blue-700 text-white' : 'border-gray-300 bg-white text-ink'
                }`}
              >
                Demain
              </button>
              <Btn
                type="button"
                variant={showAdd ? 'ghost' : 'primary'}
                onClick={() => {
                  setRang(String(missions.length + 1));
                  setShowAdd((v) => !v);
                }}
                className="!min-h-[32px] px-3 text-xs font-bold"
              >
                {showAdd ? 'Fermer' : '+ Priorité'}
              </Btn>
            </>
          )}
        </div>
      </div>

      {canManage && showAdd && (
        <div className="mt-3 flex flex-col gap-2.5 rounded-xl border border-amber-300 bg-white p-3 text-xs">
          <div className="grid gap-2 sm:grid-cols-3">
            <div className="sm:col-span-2">
              <label className="mb-1 block text-[11px] font-bold text-gray-700">
                Commande à prioriser
              </label>
              <Select
                value={commandeId}
                onChange={(e) => {
                  const id = e.target.value;
                  setCommandeId(id);
                  const found = commandes.find((c) => c.id === id);
                  if (found) {
                    setCommandeRef(found.reference);
                    setClientNom(found.clients?.nom ?? '');
                  }
                }}
                className="!min-h-[38px] w-full text-xs"
              >
                <option value="">— Choisir une commande en cours —</option>
                {commandes.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.reference}
                    {c.clients?.nom ? ` · ${c.clients.nom}` : ''}
                    {c.date_livraison ? ` (Liv. ${formatDate(c.date_livraison)})` : ''}
                  </option>
                ))}
              </Select>
            </div>
            <div>
              <label className="mb-1 block text-[11px] font-bold text-gray-700">
                Rang priorité (#1 = en premier)
              </label>
              <Input
                type="number"
                min={1}
                value={rang}
                onChange={(e) => setRang(e.target.value)}
                className="!min-h-[38px] w-full text-center font-bold"
              />
            </div>
          </div>

          <div className="grid gap-2 sm:grid-cols-3">
            <Input
              placeholder="N° commande (si saisie libre)"
              value={commandeRef}
              onChange={(e) => setCommandeRef(e.target.value)}
              className="!min-h-[36px] text-xs"
            />
            <Input
              placeholder="Client (optionnel)"
              value={clientNom}
              onChange={(e) => setClientNom(e.target.value)}
              className="!min-h-[36px] text-xs"
            />
            <Input
              type="date"
              value={selectedDate}
              onChange={(e) => setSelectedDate(e.target.value)}
              className="!min-h-[36px] text-xs font-semibold"
              aria-label="Date de la mission"
            />
          </div>

          <Input
            placeholder="Consigne / focus pour l'équipe (ex: À livrer aujourd'hui avant 16h — priorité coupe & broderie)"
            value={objectif}
            onChange={(e) => setObjectif(e.target.value)}
            className="!min-h-[38px] w-full text-xs"
          />

          <div className="flex justify-end gap-2">
            <Btn type="button" variant="ghost" onClick={() => setShowAdd(false)} className="!min-h-[34px] text-xs">
              Annuler
            </Btn>
            <Btn
              type="button"
              disabled={addMission.isPending}
              onClick={() => addMission.mutate()}
              className="!min-h-[34px] px-4 text-xs font-bold"
            >
              {addMission.isPending ? 'Publication…' : '🎯 Publier la mission'}
            </Btn>
          </div>
        </div>
      )}

      {missions.length === 0 ? (
        <p className="mt-3 rounded-lg border border-dashed border-amber-300 bg-white/80 px-3 py-2 text-xs text-gray-600">
          Aucune mission prioritaire définie pour le {formatDate(selectedDate)}. Cliquez sur <strong>+ Priorité</strong> pour indiquer à toute l&apos;équipe quelles commandes livrer en premier.
        </p>
      ) : (
        <div className="mt-3 flex flex-col gap-2">
          {missions.map((m) => {
            const isTop = m.priorite_rang === 1 && m.statut === 'en_cours';
            const isLivree = m.statut === 'livree';
            return (
              <div
                key={m.id}
                className={`flex flex-wrap items-center justify-between gap-2 rounded-xl border px-3 py-2.5 text-xs transition-colors ${
                  isLivree
                    ? 'border-green-200 bg-green-50/70 text-gray-600'
                    : isTop
                      ? 'border-brand bg-red-50/60 shadow-sm'
                      : 'border-amber-200 bg-white'
                }`}
              >
                <div className="flex min-w-0 flex-1 items-start gap-2.5">
                  <span
                    className={`mt-0.5 flex h-6 min-w-[28px] shrink-0 items-center justify-center rounded-md px-1.5 text-xs font-extrabold ${
                      isLivree
                        ? 'bg-green-600 text-white'
                        : isTop
                          ? 'bg-brand text-white'
                          : 'bg-ink text-white'
                    }`}
                  >
                    #{m.priorite_rang}
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      {m.commande_ref && (
                        <span className={`font-mono text-xs font-extrabold ${isLivree ? 'line-through' : 'text-ink'}`}>
                          {m.commande_ref}
                        </span>
                      )}
                      {m.client_nom && (
                        <span className="font-bold text-ink">· {m.client_nom}</span>
                      )}
                      {isTop && (
                        <span className="rounded bg-brand px-1.5 py-0.5 text-[10px] font-extrabold uppercase text-white">
                          🔥 À livrer en 1er
                        </span>
                      )}
                      {isLivree && (
                        <span className="rounded bg-green-600 px-1.5 py-0.5 text-[10px] font-extrabold text-white">
                          ✔ Livrée
                        </span>
                      )}
                    </div>
                    {m.objectif && (
                      <p className="mt-0.5 text-xs font-medium text-gray-700">{m.objectif}</p>
                    )}
                  </div>
                </div>

                {canManage && (
                  <div className="flex shrink-0 items-center gap-1">
                    {!isLivree && (
                      <>
                        <button
                          type="button"
                          onClick={() => changeRang.mutate({ id: m.id, nextRang: m.priorite_rang - 1 })}
                          disabled={m.priorite_rang <= 1 || changeRang.isPending}
                          className="h-7 w-7 rounded border border-gray-200 bg-white text-[11px] font-bold disabled:opacity-30"
                          title="Monter la priorité"
                        >
                          ▲
                        </button>
                        <button
                          type="button"
                          onClick={() => changeRang.mutate({ id: m.id, nextRang: m.priorite_rang + 1 })}
                          disabled={changeRang.isPending}
                          className="h-7 w-7 rounded border border-gray-200 bg-white text-[11px] font-bold disabled:opacity-30"
                          title="Descendre la priorité"
                        >
                          ▼
                        </button>
                      </>
                    )}
                    <button
                      type="button"
                      disabled={toggleStatut.isPending}
                      onClick={() => toggleStatut.mutate(m)}
                      className={`min-h-[28px] rounded border px-2 text-[11px] font-bold ${
                        isLivree
                          ? 'border-gray-300 bg-white text-gray-600'
                          : 'border-green-500 bg-green-600 text-white hover:bg-green-700'
                      }`}
                    >
                      {isLivree ? '↩ En cours' : '✔ Livrée'}
                    </button>
                    <button
                      type="button"
                      disabled={deleteMission.isPending}
                      onClick={() => {
                        if (confirm('Retirer cette mission du jour ?')) deleteMission.mutate(m.id);
                      }}
                      className="h-7 rounded border border-red-200 bg-white px-2 text-[11px] font-bold text-brand hover:bg-red-50"
                      title="Supprimer"
                    >
                      🗑
                    </button>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
