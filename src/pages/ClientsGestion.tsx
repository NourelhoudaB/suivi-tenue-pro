import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '../lib/supabase';
import { useAuth } from '../lib/auth';
import { findSimilarOptions, normalizeText } from '../lib/fuzzyMatch';
import {
  cleanPhoneDigits,
  findClientsByPhone,
  formatPhone,
  getActiveClientPhone,
  isValidPhone8,
} from '../lib/phone';
import type { ClientRecord, ClientTelephoneHistorique } from '../lib/types';
import { Btn, Card, Empty, Input, PageTitle, Spinner } from '../components/ui';
import { ClientPaletteEditor } from '../components/ClientPaletteBlock';
import { useToast } from '../components/Toast';

type TabKey = 'clients' | 'historique';

const ACTION_LABELS: Record<ClientTelephoneHistorique['action'], string> = {
  repartition_slash: 'Répartition "/" (8 fiches)',
  ajout_secours: 'Ajout téléphone secours',
  modification: 'Modification téléphones',
  hors_service: 'Statut Hors service',
  inversion: 'Inversion principal ↔ secours',
  annulation: 'Annulation',
};

export default function ClientsGestion() {
  const { hasAnyRole } = useAuth();
  const canUndoBatch = hasAnyRole(['admin', 'responsable', 'ordo']);
  const qc = useQueryClient();
  const toast = useToast();

  const [tab, setTab] = useState<TabKey>('clients');
  const [search, setSearch] = useState('');
  const [onlySecoursOrHs, setOnlySecoursOrHs] = useState(false);

  // Formulaire nouveau client
  const [showNew, setShowNew] = useState(false);
  const [newNom, setNewNom] = useState('');
  const [newTel, setNewTel] = useState('');
  const [newSecours, setNewSecours] = useState('');

  // Édition rapide d'une fiche client
  const [editingId, setEditingId] = useState<string | null>(null);
  const [paletteOpenId, setPaletteOpenId] = useState<string | null>(null);
  const [editTel, setEditTel] = useState('');
  const [editSecours, setEditSecours] = useState('');
  const [editMotif, setEditMotif] = useState('');

  const { data: clients = [], isLoading } = useQuery({
    queryKey: ['clients', 'gestion'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('clients')
        .select('id, nom, telephone, telephone_secours, telephone_hors_service, telephone_secours_hors_service, contact_partage_note, created_at, updated_at')
        .order('nom');
      if (error) throw error;
      return (data ?? []) as ClientRecord[];
    },
  });

  const { data: historique = [], isLoading: loadingHist } = useQuery({
    queryKey: ['client_telephones_historique'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('client_telephones_historique')
        .select('*')
        .order('created_at', { ascending: false })
        .limit(200);
      if (error) throw error;
      return (data ?? []) as ClientTelephoneHistorique[];
    },
  });

  const filteredClients = useMemo(() => {
    const q = normalizeText(search);
    const qDigits = cleanPhoneDigits(search);
    return clients.filter((c) => {
      if (c.nom.trim().toLowerCase() === 'stock') return false;
      if (onlySecoursOrHs && !c.telephone_secours && !c.telephone_hors_service && !c.telephone_secours_hors_service) {
        return false;
      }
      if (!q && !qDigits) return true;
      const inName = q && normalizeText(c.nom).includes(q);
      const inP = qDigits && cleanPhoneDigits(c.telephone).includes(qDigits);
      const inS = qDigits && cleanPhoneDigits(c.telephone_secours).includes(qDigits);
      const inRaw = q && normalizeText(`${c.telephone ?? ''} ${c.telephone_secours ?? ''}`).includes(q);
      return Boolean(inName || inP || inS || inRaw);
    });
  }, [clients, search, onlySecoursOrHs]);

  // Anti-doublon création nouveau client (nom proche + numéros principal/secours)
  const similarNames = useMemo(() => {
    if (newNom.trim().length < 2) return [];
    const opts = clients.map((c) => ({
      id: c.id,
      label: c.nom,
      sub: [c.telephone ? formatPhone(c.telephone) : '', c.telephone_secours ? `Secours: ${formatPhone(c.telephone_secours)}` : '']
        .filter(Boolean)
        .join(' · '),
    }));
    return findSimilarOptions(newNom, opts, 3);
  }, [clients, newNom]);

  const phoneDupesNew = useMemo(() => {
    const m1 = findClientsByPhone(clients, newTel);
    const m2 = findClientsByPhone(clients, newSecours);
    const map = new Map<string, ClientRecord>();
    for (const c of [...m1, ...m2]) map.set(c.id, c);
    return [...map.values()];
  }, [clients, newTel, newSecours]);

  // Lots de répartition "/" annulables
  const activeSlashLots = useMemo(() => {
    const map = new Map<string, { lotId: string; count: number; date: string; auteur: string }>();
    for (const h of historique) {
      if (h.action === 'repartition_slash' && h.statut === 'applique' && h.lot_id) {
        const cur = map.get(h.lot_id);
        if (cur) cur.count += 1;
        else map.set(h.lot_id, { lotId: h.lot_id, count: 1, date: h.created_at, auteur: h.auteur_nom });
      }
    }
    return [...map.values()];
  }, [historique]);

  const createClient = useMutation({
    mutationFn: async () => {
      const nom = newNom.trim();
      const tel = cleanPhoneDigits(newTel);
      const sec = cleanPhoneDigits(newSecours);
      if (!nom) throw new Error('Indiquez le nom du client');
      if (nom.toLowerCase() === 'stock') throw new Error('« Stock » n\'est pas un client valide');
      if (!isValidPhone8(tel)) throw new Error('Le téléphone principal est obligatoire et doit contenir exactement 8 chiffres');
      if (sec && !isValidPhone8(sec)) throw new Error('Le téléphone de secours doit contenir exactement 8 chiffres');
      if (sec && sec === tel) throw new Error('Le téléphone de secours doit être différent du principal');

      const { error } = await supabase.from('clients').insert({
        nom,
        telephone: tel,
        telephone_secours: sec || null,
      });
      if (error) throw error;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['clients'] });
      toast('Fiche client créée ✔', 'ok');
      setNewNom('');
      setNewTel('');
      setNewSecours('');
      setShowNew(false);
    },
    onError: (e: Error) => toast(e.message, 'err'),
  });

  const savePhones = useMutation({
    mutationFn: async ({ id, tel, sec, motif }: { id: string; tel: string; sec: string; motif: string }) => {
      const p = cleanPhoneDigits(tel);
      const s = cleanPhoneDigits(sec);
      if (p && !isValidPhone8(p)) throw new Error('Le téléphone principal doit contenir exactement 8 chiffres');
      if (s && !isValidPhone8(s)) throw new Error('Le téléphone de secours doit contenir exactement 8 chiffres');
      if (p && s && p === s) throw new Error('Le téléphone de secours doit être différent du principal');
      const { error } = await supabase.rpc('maj_telephones_client', {
        p_client_id: id,
        p_telephone: p || null,
        p_telephone_secours: s || null,
        p_motif: motif.trim(),
      });
      if (error) throw error;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['clients'] });
      qc.invalidateQueries({ queryKey: ['client_telephones_historique'] });
      toast('Téléphones mis à jour et historisés ✔', 'ok');
      setEditingId(null);
      setEditMotif('');
    },
    onError: (e: Error) => toast(e.message, 'err'),
  });

  const invertPhones = useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase.rpc('inverser_telephones_client', { p_client_id: id });
      if (error) throw error;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['clients'] });
      qc.invalidateQueries({ queryKey: ['client_telephones_historique'] });
      toast('Principal et secours inversés ✔', 'ok');
    },
    onError: (e: Error) => toast(e.message, 'err'),
  });

  const toggleHs = useMutation({
    mutationFn: async ({ id, cible, hs }: { id: string; cible: 'principal' | 'secours'; hs: boolean }) => {
      const { error } = await supabase.rpc('basculer_telephone_hors_service', {
        p_client_id: id,
        p_cible: cible,
        p_hors_service: hs,
      });
      if (error) throw error;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['clients'] });
      qc.invalidateQueries({ queryKey: ['client_telephones_historique'] });
      toast('Statut du numéro mis à jour ✔', 'ok');
    },
    onError: (e: Error) => toast(e.message, 'err'),
  });

  const undoSlashLot = useMutation({
    mutationFn: async (lotId: string) => {
      const { data, error } = await supabase.rpc('annuler_repartition_telephones', { p_lot_id: lotId });
      if (error) throw error;
      return data as number;
    },
    onSuccess: (n) => {
      qc.invalidateQueries({ queryKey: ['clients'] });
      qc.invalidateQueries({ queryKey: ['client_telephones_historique'] });
      toast(`Répartition annulée (${n} fiches restaurées) ✔`, 'ok');
    },
    onError: (e: Error) => toast(e.message, 'err'),
  });

  const countWithSecours = clients.filter((c) => Boolean(c.telephone_secours)).length;
  const countHs = clients.filter((c) => c.telephone_hors_service || c.telephone_secours_hors_service).length;

  return (
    <div className="flex flex-col gap-4">
      <PageTitle
        right={
          <Btn onClick={() => setShowNew((v) => !v)} className="!min-h-[38px] text-xs">
            {showNew ? 'Fermer' : '+ Nouveau client'}
          </Btn>
        }
      >
        Clients &amp; Téléphones
      </PageTitle>

      {/* Formulaire création client avec anti-doublon nom + 2 numéros */}
      {showNew && (
        <Card className="flex flex-col gap-3 border-2 border-brand/30 bg-surface/50 p-4">
          <div className="font-serif text-sm font-bold text-ink">Nouvelle fiche client</div>
          <div className="grid gap-3 sm:grid-cols-3">
            <div>
              <label className="mb-1 block text-xs font-semibold text-gray-700">Nom du client *</label>
              <Input
                value={newNom}
                onChange={(e) => setNewNom(e.target.value)}
                placeholder="Ex: STE TENUE PRO"
                className="!min-h-[42px] w-full text-sm"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-gray-700">Téléphone principal * (8 chiffres)</label>
              <Input
                inputMode="numeric"
                maxLength={10}
                value={newTel}
                onChange={(e) => setNewTel(cleanPhoneDigits(e.target.value).slice(0, 8))}
                placeholder="Ex: 23028321"
                className="!min-h-[42px] w-full text-sm"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-gray-700">Téléphone de secours (facultatif, 8 chiffres)</label>
              <Input
                inputMode="numeric"
                maxLength={10}
                value={newSecours}
                onChange={(e) => setNewSecours(cleanPhoneDigits(e.target.value).slice(0, 8))}
                placeholder="Ex: 52903947"
                className="!min-h-[42px] w-full text-sm"
              />
            </div>
          </div>

          {similarNames.length > 0 && (
            <div className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-950">
              <div className="font-bold">💡 Client proche déjà existant — Voulez-vous dire :</div>
              <div className="mt-1.5 flex flex-wrap gap-1.5">
                {similarNames.map((s) => (
                  <button
                    key={s.id}
                    type="button"
                    onClick={() => {
                      setSearch(s.label);
                      setShowNew(false);
                    }}
                    className="rounded-full border border-amber-400 bg-white px-3 py-1 text-xs font-bold text-ink hover:bg-brand hover:text-white"
                  >
                    ✓ Voir {s.label} {s.sub ? `(${s.sub})` : ''}
                  </button>
                ))}
              </div>
            </div>
          )}

          {phoneDupesNew.length > 0 && (
            <div className="rounded-lg border-2 border-red-300 bg-red-50 px-3 py-2 text-xs text-red-950">
              <div className="font-bold">⚠ Ce numéro existe déjà sur une fiche client :</div>
              <div className="mt-1.5 flex flex-wrap gap-2">
                {phoneDupesNew.map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => {
                      setSearch(c.nom);
                      setShowNew(false);
                    }}
                    className="rounded-md border border-red-400 bg-white px-2.5 py-1 text-xs font-bold text-brand hover:bg-brand hover:text-white"
                  >
                    Ouvrir « {c.nom} » ({formatPhone(c.telephone)}{c.telephone_secours ? ` / ${formatPhone(c.telephone_secours)}` : ''})
                  </button>
                ))}
              </div>
              <div className="mt-1 text-[11px] text-red-900">
                Pour ajouter un nouveau numéro à un client existant, modifiez directement sa fiche sans créer de doublon.
              </div>
            </div>
          )}

          <div className="flex justify-end gap-2">
            <Btn variant="ghost" onClick={() => setShowNew(false)} className="!min-h-[38px] text-xs">
              Annuler
            </Btn>
            <Btn disabled={createClient.isPending} onClick={() => createClient.mutate()} className="!min-h-[38px] text-xs">
              {createClient.isPending ? 'Création…' : '✔ Créer la fiche client'}
            </Btn>
          </div>
        </Card>
      )}

      {/* Onglets */}
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => setTab('clients')}
          className={`min-h-[38px] rounded-lg px-3.5 text-xs font-bold ${
            tab === 'clients' ? 'bg-brand text-white' : 'border border-gray-200 bg-white text-ink hover:bg-surface'
          }`}
        >
          👥 Fiches clients ({clients.filter((c) => c.nom.trim().toLowerCase() !== 'stock').length})
        </button>
        <button
          type="button"
          onClick={() => setTab('historique')}
          className={`min-h-[38px] rounded-lg px-3.5 text-xs font-bold ${
            tab === 'historique' ? 'bg-brand text-white' : 'border border-gray-200 bg-white text-ink hover:bg-surface'
          }`}
        >
          📜 Historique téléphones ({historique.length})
        </button>
        <div className="ml-auto flex flex-wrap gap-2 text-[11px] text-gray-600">
          <span className="rounded bg-blue-50 px-2 py-1 font-semibold text-blue-800">
            Avec secours : {countWithSecours}
          </span>
          {countHs > 0 && (
            <span className="rounded bg-red-50 px-2 py-1 font-semibold text-brand">
              Numéros HS : {countHs}
            </span>
          )}
        </div>
      </div>

      {tab === 'clients' && (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Rechercher par nom, téléphone principal ou téléphone de secours…"
              className="!min-h-[42px] flex-1 text-sm"
            />
            <label className="flex min-h-[42px] cursor-pointer items-center gap-2 rounded-lg border border-gray-200 bg-white px-3 text-xs font-semibold text-ink">
              <input
                type="checkbox"
                checked={onlySecoursOrHs}
                onChange={(e) => setOnlySecoursOrHs(e.target.checked)}
                className="h-4 w-4 accent-brand"
              />
              Avec secours / HS uniquement
            </label>
          </div>

          {isLoading ? (
            <Spinner />
          ) : filteredClients.length === 0 ? (
            <Empty text="Aucun client trouvé." />
          ) : (
            <div className="flex flex-col gap-2.5">
              {filteredClients.map((c) => {
                const active = getActiveClientPhone(c);
                const isEditing = editingId === c.id;
                const editDupes = isEditing
                  ? [
                      ...findClientsByPhone(clients, editTel, c.id),
                      ...findClientsByPhone(clients, editSecours, c.id),
                    ]
                  : [];

                return (
                  <Card key={c.id} className="flex flex-col gap-2.5 p-3.5">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-serif text-sm font-bold text-ink">{c.nom}</span>
                          {c.contact_partage_note && (
                            <span className="rounded bg-blue-50 px-2 py-0.5 text-[10px] font-semibold text-blue-800">
                              ℹ Contact partagé
                            </span>
                          )}
                          {active.estSecours && active.principalHorsService && (
                            <span className="rounded bg-amber-100 px-2 py-0.5 text-[10px] font-bold text-amber-900">
                              📞 Utiliser le secours ({formatPhone(active.numero)})
                            </span>
                          )}
                          {active.tousHorsService && (
                            <span className="rounded bg-red-100 px-2 py-0.5 text-[10px] font-bold text-brand">
                              ⚠ Tous les numéros hors service
                            </span>
                          )}
                        </div>

                        <div className="mt-1.5 flex flex-wrap gap-2 text-xs">
                          <span
                            className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 ${
                              c.telephone_hors_service
                                ? 'border-red-200 bg-red-50 text-red-800 line-through'
                                : 'border-gray-200 bg-surface text-ink'
                            }`}
                          >
                            <span className="text-[10px] font-bold uppercase text-gray-500 no-underline">Principal :</span>
                            <strong className="font-mono">{c.telephone ? formatPhone(c.telephone) : '—'}</strong>
                            {c.telephone_hors_service && (
                              <span className="ml-1 rounded bg-red-600 px-1 text-[9px] font-bold text-white no-underline">
                                HS
                              </span>
                            )}
                          </span>

                          <span
                            className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 ${
                              c.telephone_secours_hors_service
                                ? 'border-red-200 bg-red-50 text-red-800 line-through'
                                : c.telephone_secours
                                  ? 'border-blue-200 bg-blue-50 text-blue-900'
                                  : 'border-dashed border-gray-200 bg-white text-gray-400'
                            }`}
                          >
                            <span className="text-[10px] font-bold uppercase opacity-75 no-underline">Secours :</span>
                            <strong className="font-mono">{c.telephone_secours ? formatPhone(c.telephone_secours) : 'Aucun'}</strong>
                            {c.telephone_secours_hors_service && (
                              <span className="ml-1 rounded bg-red-600 px-1 text-[9px] font-bold text-white no-underline">
                                HS
                              </span>
                            )}
                          </span>
                        </div>
                      </div>

                      <div className="flex flex-wrap gap-1.5">
                        <button
                          type="button"
                          onClick={() => setPaletteOpenId(paletteOpenId === c.id ? null : c.id)}
                          className={`min-h-[34px] rounded border px-2.5 text-xs font-semibold ${
                            paletteOpenId === c.id
                              ? 'border-pink-600 bg-pink-600 text-white'
                              : 'border-pink-300 bg-pink-50 text-pink-900 hover:bg-pink-100'
                          }`}
                        >
                          🎨 {paletteOpenId === c.id ? 'Fermer palette' : 'Palette'}
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            if (isEditing) {
                              setEditingId(null);
                            } else {
                              setEditingId(c.id);
                              setEditTel(cleanPhoneDigits(c.telephone));
                              setEditSecours(cleanPhoneDigits(c.telephone_secours));
                              setEditMotif('');
                            }
                          }}
                          className="min-h-[34px] rounded border border-gray-300 bg-white px-2.5 text-xs font-semibold text-ink hover:border-brand hover:text-brand"
                        >
                          {isEditing ? 'Fermer' : c.telephone_secours ? '✏ Modifier' : '+ Ajouter secours'}
                        </button>

                        {c.telephone_secours && (
                          <button
                            type="button"
                            disabled={invertPhones.isPending}
                            onClick={() => invertPhones.mutate(c.id)}
                            className="min-h-[34px] rounded border border-blue-300 bg-blue-50 px-2.5 text-xs font-semibold text-blue-900 hover:bg-blue-100"
                            title="Inverser téléphone principal et téléphone de secours"
                          >
                            ⇄ Inverser
                          </button>
                        )}

                        {c.telephone && (
                          <button
                            type="button"
                            disabled={toggleHs.isPending}
                            onClick={() =>
                              toggleHs.mutate({ id: c.id, cible: 'principal', hs: !c.telephone_hors_service })
                            }
                            className={`min-h-[34px] rounded border px-2.5 text-xs font-semibold ${
                              c.telephone_hors_service
                                ? 'border-green-300 bg-green-50 text-green-800 hover:bg-green-100'
                                : 'border-red-200 bg-red-50 text-brand hover:bg-red-100'
                            }`}
                          >
                            {c.telephone_hors_service ? '✓ Réactiver principal' : '🚫 Principal HS'}
                          </button>
                        )}

                        {c.telephone_secours && (
                          <button
                            type="button"
                            disabled={toggleHs.isPending}
                            onClick={() =>
                              toggleHs.mutate({ id: c.id, cible: 'secours', hs: !c.telephone_secours_hors_service })
                            }
                            className={`min-h-[34px] rounded border px-2.5 text-xs font-semibold ${
                              c.telephone_secours_hors_service
                                ? 'border-green-300 bg-green-50 text-green-800 hover:bg-green-100'
                                : 'border-amber-200 bg-amber-50 text-amber-900 hover:bg-amber-100'
                            }`}
                          >
                            {c.telephone_secours_hors_service ? '✓ Réactiver secours' : '🚫 Secours HS'}
                          </button>
                        )}
                      </div>
                    </div>

                    {paletteOpenId === c.id && (
                      <ClientPaletteEditor clientId={c.id} clientNom={c.nom} />
                    )}

                    {isEditing && (
                      <div className="flex flex-col gap-2.5 rounded-lg border border-gray-200 bg-surface/60 p-3">
                        <div className="grid gap-2.5 sm:grid-cols-3">
                          <div>
                            <label className="mb-1 block text-[11px] font-semibold text-gray-700">
                              Téléphone principal (8 chiffres)
                            </label>
                            <Input
                              inputMode="numeric"
                              maxLength={8}
                              value={editTel}
                              onChange={(e) => setEditTel(cleanPhoneDigits(e.target.value).slice(0, 8))}
                              placeholder="8 chiffres"
                              className="!min-h-[38px] w-full bg-white text-xs"
                            />
                          </div>
                          <div>
                            <label className="mb-1 block text-[11px] font-semibold text-gray-700">
                              Téléphone de secours (8 chiffres)
                            </label>
                            <Input
                              inputMode="numeric"
                              maxLength={8}
                              value={editSecours}
                              onChange={(e) => setEditSecours(cleanPhoneDigits(e.target.value).slice(0, 8))}
                              placeholder="Facultatif (8 chiffres)"
                              className="!min-h-[38px] w-full bg-white text-xs"
                            />
                          </div>
                          <div>
                            <label className="mb-1 block text-[11px] font-semibold text-gray-700">Motif (facultatif)</label>
                            <Input
                              value={editMotif}
                              onChange={(e) => setEditMotif(e.target.value)}
                              placeholder="Ex: Nouveau numéro communiqué par le client"
                              className="!min-h-[38px] w-full bg-white text-xs"
                            />
                          </div>
                        </div>

                        {editDupes.length > 0 && (
                          <div className="rounded border border-amber-300 bg-amber-50 px-2.5 py-1.5 text-[11px] text-amber-950">
                            ⚠ Ce numéro figure aussi sur : <strong>{editDupes.map((d) => d.nom).join(', ')}</strong>
                          </div>
                        )}

                        <div className="flex justify-end gap-2">
                          <Btn variant="ghost" onClick={() => setEditingId(null)} className="!min-h-[36px] text-xs">
                            Annuler
                          </Btn>
                          <Btn
                            disabled={savePhones.isPending}
                            onClick={() =>
                              savePhones.mutate({ id: c.id, tel: editTel, sec: editSecours, motif: editMotif })
                            }
                            className="!min-h-[36px] text-xs"
                          >
                            {savePhones.isPending ? 'Enregistrement…' : '✔ Enregistrer'}
                          </Btn>
                        </div>
                      </div>
                    )}
                  </Card>
                );
              })}
            </div>
          )}
        </>
      )}

      {tab === 'historique' && (
        <div className="flex flex-col gap-3">
          {canUndoBatch && activeSlashLots.length > 0 && (
            <Card className="flex flex-wrap items-center justify-between gap-2 border-amber-300 bg-amber-50 p-3.5 text-xs">
              <div>
                <div className="font-bold text-amber-950">
                  Répartition des fiches avec « / » appliquée ({activeSlashLots[0].count} fiches)
                </div>
                <div className="text-[11px] text-amber-900">
                  Vous pouvez annuler ce lot à tout moment pour restaurer exactement les anciens champs « N°1 / N°2 ».
                </div>
              </div>
              <Btn
                variant="ghost"
                disabled={undoSlashLot.isPending}
                onClick={() => {
                  if (window.confirm('Annuler la répartition des 8 fiches "/" et restaurer les valeurs d\'origine ?')) {
                    undoSlashLot.mutate(activeSlashLots[0].lotId);
                  }
                }}
                className="!min-h-[36px] border-amber-400 bg-white text-xs text-amber-950"
              >
                ↩ Annuler la répartition ({activeSlashLots[0].count})
              </Btn>
            </Card>
          )}

          {loadingHist ? (
            <Spinner />
          ) : historique.length === 0 ? (
            <Empty text="Aucun événement enregistré dans l'historique téléphones." />
          ) : (
            <div className="flex flex-col gap-2">
              {historique.map((h) => (
                <Card key={h.id} className="flex flex-col gap-1 p-3 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="font-bold text-ink">{h.client_nom}</span>
                      <span className="rounded bg-surface px-2 py-0.5 text-[10px] font-bold text-gray-700">
                        {ACTION_LABELS[h.action]}
                      </span>
                      {h.statut === 'annule' && (
                        <span className="rounded bg-gray-200 px-2 py-0.5 text-[10px] font-bold text-gray-600">
                          Annulé
                        </span>
                      )}
                    </div>
                    <span className="text-[11px] text-gray-500">
                      {h.auteur_nom} · {new Date(h.created_at).toLocaleString('fr-FR')}
                    </span>
                  </div>
                  <div className="text-[11px] text-gray-700">
                    Principal : <code className="rounded bg-gray-100 px-1">{h.ancien_telephone || '—'}</code> →{' '}
                    <code className="rounded bg-gray-100 px-1 font-bold">{h.nouveau_telephone || '—'}</code>
                    {h.nouveau_principal_hs ? ' (HS)' : ''} · Secours :{' '}
                    <code className="rounded bg-gray-100 px-1">{h.ancien_secours || '—'}</code> →{' '}
                    <code className="rounded bg-gray-100 px-1 font-bold">{h.nouveau_secours || '—'}</code>
                    {h.nouveau_secours_hs ? ' (HS)' : ''}
                  </div>
                  {h.motif && <div className="text-[11px] italic text-gray-500">{h.motif}</div>}
                </Card>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
