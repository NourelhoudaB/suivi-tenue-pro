import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '../lib/supabase';
import { useAuth } from '../lib/auth';
import { formatDateTime } from '../lib/format';
import type { ClientPaletteCouleur, ClientPaletteHistorique } from '../lib/types';
import { Btn, Input } from './ui';
import { useToast } from './Toast';

/** Charge la palette de couleurs d'un client par client_id. */
export function useClientPalette(clientId: string | null | undefined) {
  return useQuery({
    queryKey: ['client_palettes_couleurs', 'client', clientId ?? ''],
    enabled: Boolean(clientId),
    queryFn: async () => {
      const { data, error } = await supabase
        .from('client_palettes_couleurs')
        .select('*')
        .eq('client_id', clientId!)
        .order('created_at', { ascending: true });
      if (error) return [] as ClientPaletteCouleur[];
      return (data ?? []) as ClientPaletteCouleur[];
    },
  });
}

/** Charge la palette de couleurs du client lié à une commande (par commande_id). */
export function useClientPaletteByCommande(commandeId: string | null | undefined) {
  return useQuery({
    queryKey: ['client_palettes_couleurs', 'cmd', commandeId ?? ''],
    enabled: Boolean(commandeId),
    queryFn: async () => {
      const { data: cmd } = await supabase
        .from('commandes')
        .select('client_id')
        .eq('id', commandeId!)
        .maybeSingle();
      const cid = (cmd as { client_id?: string | null } | null)?.client_id;
      if (!cid) return { clientId: null as string | null, colors: [] as ClientPaletteCouleur[] };
      const { data, error } = await supabase
        .from('client_palettes_couleurs')
        .select('*')
        .eq('client_id', cid)
        .order('created_at', { ascending: true });
      if (error) return { clientId: cid, colors: [] as ClientPaletteCouleur[] };
      return { clientId: cid, colors: (data ?? []) as ClientPaletteCouleur[] };
    },
  });
}

/** Affichage compact (lecture seule) de la palette de couleurs du client sur une tâche/commande. */
export function CommandeClientPaletteBadge({
  commandeId,
  clientId,
  compact = false,
}: {
  commandeId?: string | null;
  clientId?: string | null;
  compact?: boolean;
}) {
  const byClient = useClientPalette(clientId);
  const byCmd = useClientPaletteByCommande(!clientId ? commandeId : null);
  const colors = clientId ? (byClient.data ?? []) : (byCmd.data?.colors ?? []);

  if (!colors.length) return null;

  return (
    <div
      className={`flex flex-wrap items-center gap-1.5 rounded-lg border border-pink-200 bg-pink-50/60 ${
        compact ? 'px-2.5 py-1.5 text-[11px]' : 'px-3 py-2 text-xs'
      }`}
    >
      <span className="font-bold text-pink-950">🎨 Palette client :</span>
      {colors.map((c) => (
        <span
          key={c.id}
          className="inline-flex items-center gap-1.5 rounded-full border border-pink-200 bg-white px-2 py-0.5 text-[11px] font-semibold text-ink shadow-sm"
          title={`${c.nom}${c.reference ? ` (${c.reference})` : ''} · ${c.code_hex}`}
        >
          <span
            className="h-3 w-3 shrink-0 rounded-full border border-gray-300"
            style={{ backgroundColor: c.code_hex || '#1F2937' }}
          />
          <span>{c.nom}</span>
          {c.reference && <span className="font-mono text-[10px] text-gray-500">{c.reference}</span>}
        </span>
      ))}
    </div>
  );
}

/** Éditeur complet + historique de la palette de couleurs d'un client (Graphistes & Commerciaux). */
export function ClientPaletteEditor({
  clientId,
  clientNom,
  compact = false,
}: {
  clientId: string;
  clientNom?: string;
  compact?: boolean;
}) {
  const { hasAnyRole, profile } = useAuth();
  const canEdit = hasAnyRole(['graphiste', 'commercial', 'ordo', 'responsable']);
  const qc = useQueryClient();
  const toast = useToast();

  const { data: colors = [] } = useClientPalette(clientId);
  const [showHistory, setShowHistory] = useState(false);
  const { data: history = [] } = useQuery({
    queryKey: ['client_palettes_historique', clientId],
    enabled: showHistory && Boolean(clientId),
    queryFn: async () => {
      const { data, error } = await supabase
        .from('client_palettes_historique')
        .select('*')
        .eq('client_id', clientId)
        .order('created_at', { ascending: false })
        .limit(50);
      if (error) return [] as ClientPaletteHistorique[];
      return (data ?? []) as ClientPaletteHistorique[];
    },
  });

  const [editingId, setEditingId] = useState<string | null>(null);
  const [nom, setNom] = useState('');
  const [reference, setReference] = useState('');
  const [codeHex, setCodeHex] = useState('#C8102E');

  function resetForm() {
    setEditingId(null);
    setNom('');
    setReference('');
    setCodeHex('#C8102E');
  }

  const saveColor = useMutation({
    mutationFn: async () => {
      const cleanNom = nom.trim();
      if (!cleanNom) throw new Error('Indiquez le nom de la couleur');
      const payload = {
        client_id: clientId,
        nom: cleanNom,
        reference: reference.trim(),
        code_hex: codeHex || '#1F2937',
        updated_by: profile?.id ?? null,
        updated_at: new Date().toISOString(),
      };
      if (editingId) {
        const { error } = await supabase.from('client_palettes_couleurs').update(payload).eq('id', editingId);
        if (error) throw new Error(error.message);
      } else {
        const { error } = await supabase.from('client_palettes_couleurs').insert(payload);
        if (error) throw new Error(error.message);
      }
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['client_palettes_couleurs'] });
      qc.invalidateQueries({ queryKey: ['client_palettes_historique', clientId] });
      toast(editingId ? 'Couleur modifiée ✔' : 'Couleur ajoutée à la palette ✔', 'ok');
      resetForm();
    },
    onError: (e: Error) => toast(e.message, 'err'),
  });

  const deleteColor = useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase.from('client_palettes_couleurs').delete().eq('id', id);
      if (error) throw new Error(error.message);
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['client_palettes_couleurs'] });
      qc.invalidateQueries({ queryKey: ['client_palettes_historique', clientId] });
      toast('Couleur supprimée ✔', 'ok');
    },
    onError: (e: Error) => toast(e.message, 'err'),
  });

  return (
    <div className={`flex flex-col gap-2.5 rounded-xl border border-pink-200 bg-pink-50/40 ${compact ? 'p-2.5' : 'p-3.5'} text-xs`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="font-bold text-pink-950">
          🎨 Palette de couleurs{clientNom ? ` — ${clientNom}` : ''} ({colors.length})
        </div>
        <button
          type="button"
          onClick={() => setShowHistory((v) => !v)}
          className="rounded border border-pink-300 bg-white px-2 py-0.5 text-[11px] font-semibold text-pink-900 hover:bg-pink-100"
        >
          {showHistory ? '▴ Masquer historique' : '🕒 Historique'}
        </button>
      </div>

      {/* Liste des couleurs existantes */}
      {colors.length === 0 ? (
        <div className="text-[11px] text-gray-500">Aucune couleur enregistrée pour ce client.</div>
      ) : (
        <div className="flex flex-wrap gap-1.5">
          {colors.map((c) => (
            <div
              key={c.id}
              className="flex items-center gap-2 rounded-lg border border-gray-200 bg-white px-2.5 py-1.5 shadow-sm"
            >
              <span
                className="h-5 w-5 shrink-0 rounded-md border border-gray-300 shadow-inner"
                style={{ backgroundColor: c.code_hex || '#1F2937' }}
                title={c.code_hex}
              />
              <div className="min-w-0">
                <div className="font-bold text-ink">{c.nom}</div>
                <div className="font-mono text-[10px] text-gray-500">
                  {c.reference || c.code_hex}
                </div>
              </div>
              {canEdit && (
                <div className="ml-1 flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => {
                      setEditingId(c.id);
                      setNom(c.nom);
                      setReference(c.reference);
                      setCodeHex(c.code_hex || '#1F2937');
                    }}
                    className="rounded border border-gray-200 px-1.5 py-0.5 text-[10px] font-bold text-gray-600 hover:border-brand hover:text-brand"
                    title="Modifier"
                  >
                    ✎
                  </button>
                  <button
                    type="button"
                    disabled={deleteColor.isPending}
                    onClick={() => {
                      if (window.confirm(`Supprimer la couleur « ${c.nom} » de la palette ?`)) {
                        deleteColor.mutate(c.id);
                      }
                    }}
                    className="rounded border border-red-200 px-1.5 py-0.5 text-[10px] font-bold text-brand hover:bg-red-50 disabled:opacity-50"
                    title="Supprimer"
                  >
                    ✕
                  </button>
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      {/* Formulaire ajout / modification */}
      {canEdit && (
        <div className="grid grid-cols-1 gap-2 rounded-lg border border-pink-200 bg-white p-2.5 sm:grid-cols-[auto_1fr_1fr_auto]">
          <div className="flex items-center gap-1.5">
            <input
              type="color"
              value={codeHex}
              onChange={(e) => setCodeHex(e.target.value)}
              aria-label="Aperçu couleur"
              className="h-9 w-11 cursor-pointer rounded border border-gray-300 bg-white p-0.5"
            />
            <span className="font-mono text-[10px] text-gray-500 sm:hidden">{codeHex}</span>
          </div>
          <Input
            value={nom}
            onChange={(e) => setNom(e.target.value)}
            placeholder="Nom de la couleur (ex: Rouge Tenue Pro) *"
            className="!min-h-[36px] text-xs"
          />
          <Input
            value={reference}
            onChange={(e) => setReference(e.target.value)}
            placeholder="Référence (ex: Pantone 186 C, CMJN…)"
            className="!min-h-[36px] text-xs"
          />
          <div className="flex items-center gap-1">
            <Btn
              type="button"
              disabled={saveColor.isPending || !nom.trim()}
              onClick={() => saveColor.mutate()}
              className="!min-h-[36px] px-3 text-xs font-bold"
            >
              {saveColor.isPending ? '…' : editingId ? '✔ Modifier' : '+ Ajouter'}
            </Btn>
            {editingId && (
              <button
                type="button"
                onClick={resetForm}
                className="min-h-[36px] rounded border border-gray-200 px-2 text-xs text-gray-600 hover:text-ink"
              >
                Annuler
              </button>
            )}
          </div>
        </div>
      )}

      {/* Historique des modifications */}
      {showHistory && (
        <div className="rounded-lg border border-gray-200 bg-white p-2.5">
          <div className="mb-1.5 text-[11px] font-bold uppercase tracking-wide text-gray-500">
            Historique de la palette ({history.length})
          </div>
          {history.length === 0 ? (
            <div className="text-[11px] text-gray-400">Aucune modification enregistrée.</div>
          ) : (
            <div className="flex max-h-48 flex-col gap-1 overflow-y-auto">
              {history.map((h) => (
                <div key={h.id} className="flex flex-wrap items-center justify-between gap-2 border-b border-gray-100 py-1 text-[11px] last:border-b-0">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span
                      className={`rounded px-1.5 py-0.5 text-[10px] font-bold uppercase ${
                        h.action === 'ajout'
                          ? 'bg-green-100 text-green-800'
                          : h.action === 'modification'
                            ? 'bg-amber-100 text-amber-900'
                            : 'bg-red-100 text-brand'
                      }`}
                    >
                      {h.action}
                    </span>
                    {h.avant && (
                      <span className="inline-flex items-center gap-1 text-gray-500 line-through">
                        <span className="h-2.5 w-2.5 rounded-full border" style={{ backgroundColor: h.avant.code_hex }} />
                        {h.avant.nom}{h.avant.reference ? ` (${h.avant.reference})` : ''}
                      </span>
                    )}
                    {h.avant && h.apres && <span>→</span>}
                    {h.apres && (
                      <span className="inline-flex items-center gap-1 font-semibold text-ink">
                        <span className="h-2.5 w-2.5 rounded-full border" style={{ backgroundColor: h.apres.code_hex }} />
                        {h.apres.nom}{h.apres.reference ? ` (${h.apres.reference})` : ''}
                      </span>
                    )}
                  </div>
                  <div className="text-[10px] text-gray-500">
                    {h.auteur_nom || 'Utilisateur'}{h.auteur_role ? ` (${h.auteur_role})` : ''} · {formatDateTime(h.created_at)}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
