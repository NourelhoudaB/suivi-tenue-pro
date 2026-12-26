import { useMemo, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { supabase } from '../../lib/supabase';
import { formatTnd } from '../../lib/bonCommandeAchatPdf';
import type { DemandeAchat, Fournisseur } from '../../lib/types';
import { Btn, Card, Empty, Input, Select } from '../ui';
import { useToast } from '../Toast';

const CONDITIONS_OPTIONS = ['Comptant', '15 jours', '30 jours', '60 jours', 'Traite 30j', 'Traite 60j'] as const;

export function FinanceFournisseursTab({
  fournisseurs,
  demandes,
  canManage,
}: {
  fournisseurs: Fournisseur[];
  demandes: DemandeAchat[];
  canManage: boolean;
}) {
  const qc = useQueryClient();
  const toast = useToast();
  const [search, setSearch] = useState('');
  const [showForm, setShowForm] = useState(false);
  const [editId, setEditId] = useState<string | null>(null);
  const [nom, setNom] = useState('');
  const [telephone, setTelephone] = useState('');
  const [email, setEmail] = useState('');
  const [matriculeFiscal, setMatriculeFiscal] = useState('');
  const [delaiJours, setDelaiJours] = useState('');
  const [conditions, setConditions] = useState<string>('Comptant');
  const [notes, setNotes] = useState('');

  function resetForm() {
    setEditId(null);
    setNom('');
    setTelephone('');
    setEmail('');
    setMatriculeFiscal('');
    setDelaiJours('');
    setConditions('Comptant');
    setNotes('');
    setShowForm(false);
  }

  function startEdit(f: Fournisseur) {
    setEditId(f.id);
    setNom(f.nom);
    setTelephone(f.telephone || '');
    setEmail(f.email || '');
    setMatriculeFiscal(f.matricule_fiscal || '');
    setDelaiJours(f.delai_livraison_jours != null ? String(f.delai_livraison_jours) : '');
    setConditions(f.conditions_paiement || 'Comptant');
    setNotes(f.notes || '');
    setShowForm(true);
  }

  const saveFournisseur = useMutation({
    mutationFn: async () => {
      const cleanNom = nom.trim();
      if (!cleanNom) throw new Error('Le nom du fournisseur est obligatoire');
      const payload = {
        nom: cleanNom,
        telephone: telephone.trim(),
        email: email.trim(),
        matricule_fiscal: matriculeFiscal.trim(),
        delai_livraison_jours: delaiJours.trim() ? Math.max(0, parseInt(delaiJours, 10) || 0) : null,
        conditions_paiement: conditions,
        notes: notes.trim(),
        updated_at: new Date().toISOString(),
      };
      if (editId) {
        const { error } = await supabase.from('fournisseurs').update(payload).eq('id', editId);
        if (error) throw error;
      } else {
        const { error } = await supabase.from('fournisseurs').insert(payload);
        if (error) throw error;
      }
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['fournisseurs'] });
      toast(editId ? 'Fournisseur mis à jour ✔' : 'Fournisseur ajouté au répertoire ✔', 'ok');
      resetForm();
    },
    onError: (e: Error) => toast(e.message, 'err'),
  });

  // Statistiques et derniers prix unitaires par fournisseur
  const statsByName = useMemo(() => {
    const map = new Map<
      string,
      { nb: number; total: number; reste: number; lastPrices: { article: string; pu: number; date: string }[] }
    >();
    for (const d of demandes) {
      const key = (d.fournisseur || '').trim().toLowerCase();
      if (!key) continue;
      const cur = map.get(key) ?? { nb: 0, total: 0, reste: 0, lastPrices: [] };
      if (d.statut === 'commandee' || d.statut === 'recue') {
        const amt =
          d.montant_reel != null && Number(d.montant_reel) > 0
            ? Number(d.montant_reel)
            : d.montant_estime != null && Number(d.montant_estime) > 0
              ? Number(d.montant_estime)
              : (Number(d.prix_unitaire) || 0) * (Number(d.quantite) || 0);
        cur.nb += 1;
        cur.total += amt;
        if (d.statut_paiement !== 'paye') cur.reste += amt;
      }
      if (d.prix_unitaire != null && Number(d.prix_unitaire) > 0) {
        if (!cur.lastPrices.some((p) => p.article.toLowerCase() === d.article.toLowerCase())) {
          cur.lastPrices.push({
            article: d.article,
            pu: Number(d.prix_unitaire),
            date: (d.created_at || '').slice(0, 10),
          });
        }
      }
      map.set(key, cur);
    }
    return map;
  }, [demandes]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return fournisseurs.filter((f) => {
      if (!q) return true;
      return `${f.nom} ${f.telephone} ${f.email} ${f.matricule_fiscal} ${f.conditions_paiement}`.toLowerCase().includes(q);
    });
  }, [fournisseurs, search]);

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Input
          type="search"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Rechercher fournisseur, téléphone, matricule…"
          className="!min-h-[36px] min-w-[220px] flex-1 text-xs sm:max-w-xs"
        />
        {canManage && (
          <Btn
            type="button"
            variant="orange"
            onClick={() => (showForm ? resetForm() : setShowForm(true))}
            className="!min-h-[36px] text-xs font-bold"
          >
            {showForm ? '✕ Fermer' : '+ Nouveau fournisseur'}
          </Btn>
        )}
      </div>

      {showForm && canManage && (
        <Card className="flex flex-col gap-2.5 border-2 border-indigo-200 bg-indigo-50/30 p-3.5 text-xs">
          <div className="font-serif text-sm font-bold text-ink">
            {editId ? 'Modifier le fournisseur' : 'Ajouter un fournisseur au répertoire'}
          </div>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
            <Input value={nom} onChange={(e) => setNom(e.target.value)} placeholder="Nom fournisseur *" className="!min-h-[36px] bg-white text-xs font-bold" />
            <Input value={telephone} onChange={(e) => setTelephone(e.target.value)} placeholder="Téléphone" className="!min-h-[36px] bg-white text-xs" />
            <Input value={email} onChange={(e) => setEmail(e.target.value)} placeholder="Email" className="!min-h-[36px] bg-white text-xs" />
            <Input value={matriculeFiscal} onChange={(e) => setMatriculeFiscal(e.target.value)} placeholder="Matricule fiscal (MF)" className="!min-h-[36px] bg-white text-xs font-mono" />
            <Input type="number" min={0} value={delaiJours} onChange={(e) => setDelaiJours(e.target.value)} placeholder="Délai moyen livraison (jours)" className="!min-h-[36px] bg-white text-xs" />
            <Select value={conditions} onChange={(e) => setConditions(e.target.value)} className="!min-h-[36px] bg-white text-xs font-semibold">
              {CONDITIONS_OPTIONS.map((c) => (
                <option key={c} value={c}>
                  Conditions : {c}
                </option>
              ))}
            </Select>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Input value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Notes (RIB, contact commercial, remises…)" className="!min-h-[36px] flex-1 bg-white text-xs" />
            <Btn type="button" variant="green" disabled={saveFournisseur.isPending} onClick={() => saveFournisseur.mutate()} className="!min-h-[36px] text-xs font-bold">
              💾 {editId ? 'Mettre à jour' : 'Enregistrer'}
            </Btn>
          </div>
        </Card>
      )}

      {filtered.length === 0 ? (
        <Empty text="Aucun fournisseur enregistré. Ajoutez vos fournisseurs pour les sélectionner en 1 clic et suivre leurs prix." />
      ) : (
        <div className="grid grid-cols-1 gap-2.5 md:grid-cols-2">
          {filtered.map((f) => {
            const st = statsByName.get(f.nom.trim().toLowerCase());
            return (
              <Card key={f.id} className="flex flex-col gap-2 p-3.5 text-xs">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="font-serif text-sm font-bold text-ink">{f.nom}</span>
                      <span className="rounded bg-indigo-50 px-2 py-0.5 text-[10px] font-bold text-indigo-900">
                        {f.conditions_paiement}
                      </span>
                      {f.delai_livraison_jours != null && (
                        <span className="rounded bg-gray-100 px-1.5 py-0.5 text-[10px] font-semibold text-gray-700">
                          ⏱ {f.delai_livraison_jours}j
                        </span>
                      )}
                    </div>
                    <div className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-[11px] text-gray-600">
                      {f.telephone && <span>📞 {f.telephone}</span>}
                      {f.email && <span>✉ {f.email}</span>}
                      {f.matricule_fiscal && <span className="font-mono">MF: {f.matricule_fiscal}</span>}
                    </div>
                  </div>
                  {canManage && (
                    <button
                      type="button"
                      onClick={() => startEdit(f)}
                      className="rounded border border-gray-200 px-2 py-1 text-[11px] font-semibold text-gray-600 hover:border-brand hover:text-brand"
                    >
                      ✏ Modifier
                    </button>
                  )}
                </div>

                {st && (
                  <div className="flex flex-wrap items-center gap-3 rounded-lg bg-surface/60 px-2.5 py-1.5 text-[11px]">
                    <span>
                      Achats : <strong>{st.nb}</strong>
                    </span>
                    <span>
                      Total : <strong className="font-mono text-ink">{formatTnd(st.total)}</strong>
                    </span>
                    <span>
                      Reste à payer : <strong className="font-mono text-brand">{formatTnd(st.reste)}</strong>
                    </span>
                  </div>
                )}

                {st && st.lastPrices.length > 0 && (
                  <div className="flex flex-wrap gap-1 text-[10px]">
                    <span className="font-bold text-gray-500">Derniers PU :</span>
                    {st.lastPrices.slice(0, 4).map((lp) => (
                      <span key={lp.article} className="rounded bg-amber-50 px-1.5 py-0.5 font-semibold text-amber-950">
                        {lp.article} : {formatTnd(lp.pu)}
                      </span>
                    ))}
                  </div>
                )}

                {f.notes && <div className="text-[11px] italic text-gray-500">{f.notes}</div>}
              </Card>
            );
          })}
        </div>
      )}
    </div>
  );
}
