import { useMemo, useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '../lib/supabase';
import { useAuth } from '../lib/auth';
import { ROLE_LABELS } from '../lib/constants';
import { formatDateTime, matchesOrderSearch } from '../lib/format';
import type { AppRole, CommandeAlerteChangement, TypeChangementAlerte } from '../lib/types';
import { Btn, Card, Empty, Input, PageTitle, Spinner } from '../components/ui';
import { ACCEPTED_LOGO_FORMATS, isPreviewableLogoFile, uploadLogoFile } from '../components/ImagePicker';
import { TYPE_CHANGEMENT_LABELS } from '../components/CommandeAlertesChangementBlock';
import { useToast } from '../components/Toast';

const TYPES_OPTIONS: { value: TypeChangementAlerte; label: string; icon: string }[] = [
  { value: 'logo', label: 'Logo', icon: '🎨' },
  { value: 'conception', label: 'Conception', icon: '📐' },
  { value: 'quantite', label: 'Quantité', icon: '🔢' },
  { value: 'couleur', label: 'Couleur', icon: '🎯' },
  { value: 'autre', label: 'Autres détails', icon: '📝' },
];

interface CommandeOption {
  id: string;
  reference: string;
  date_livraison: string | null;
  clients?: { nom: string; telephone?: string | null; telephone_secours?: string | null } | null;
}

export default function AlertesChangement() {
  const { session, profile, hasAnyRole } = useAuth();
  const qc = useQueryClient();
  const toast = useToast();

  const canCreate = hasAnyRole(['commercial', 'graphiste']);

  const [cmdSearch, setCmdSearch] = useState('');
  const [selectedCmdId, setSelectedCmdId] = useState('');
  const [selectedTypes, setSelectedTypes] = useState<TypeChangementAlerte[]>(['logo']);
  const [message, setMessage] = useState('');
  const [imageFile, setImageFile] = useState<File | null>(null);
  const [imagePreview, setImagePreview] = useState<string | null>(null);
  const [listSearch, setListSearch] = useState('');

  const { data: commandes = [] } = useQuery({
    queryKey: ['commandes', 'alertes_changement_picker'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('commandes')
        .select('id, reference, date_livraison, clients(nom, telephone, telephone_secours)')
        .order('created_at', { ascending: false })
        .limit(200);
      if (error) return [] as CommandeOption[];
      return (data ?? []) as unknown as CommandeOption[];
    },
  });

  const { data: alertes = [], isLoading } = useQuery({
    queryKey: ['commande_alertes_changement', 'all'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('commande_alertes_changement')
        .select('*')
        .order('created_at', { ascending: false })
        .limit(150);
      if (error) throw error;
      return (data ?? []) as CommandeAlerteChangement[];
    },
  });

  const filteredCommandes = useMemo(() => {
    const q = cmdSearch.trim();
    if (!q) return commandes.slice(0, 40);
    return commandes
      .filter((c) =>
        matchesOrderSearch(q, [
          c.reference,
          c.clients?.nom,
          c.clients?.telephone,
          c.clients?.telephone_secours,
        ]),
      )
      .slice(0, 40);
  }, [commandes, cmdSearch]);

  const selectedCmd = useMemo(
    () => commandes.find((c) => c.id === selectedCmdId) ?? null,
    [commandes, selectedCmdId],
  );

  const filteredAlertes = useMemo(() => {
    const q = listSearch.trim();
    if (!q) return alertes;
    return alertes.filter((a) =>
      matchesOrderSearch(q, [
        a.commande_ref,
        a.message,
        a.auteur_nom,
        ...(a.types_changement ?? []),
      ]),
    );
  }, [alertes, listSearch]);

  function toggleType(val: TypeChangementAlerte) {
    setSelectedTypes((prev) =>
      prev.includes(val) ? (prev.length > 1 ? prev.filter((x) => x !== val) : prev) : [...prev, val],
    );
  }

  function handleFileChange(file: File | null) {
    setImageFile(file);
    if (!file) {
      setImagePreview(null);
      return;
    }
    if (isPreviewableLogoFile(file.name, file.type)) {
      const url = URL.createObjectURL(file);
      setImagePreview(url);
    } else {
      setImagePreview(null);
    }
  }

  const sendAlerte = useMutation({
    mutationFn: async () => {
      if (!selectedCmd) throw new Error('Veuillez sélectionner une commande.');
      if (!selectedTypes.length) throw new Error('Sélectionnez au moins un type de changement.');
      if (!message.trim()) throw new Error('Veuillez saisir un message décrivant le changement.');

      let imageUrl: string | null = null;
      if (imageFile) {
        const up = await uploadLogoFile(imageFile, 'alertes-changement');
        imageUrl = up.url;
      }

      const { error } = await supabase.from('commande_alertes_changement').insert({
        commande_id: selectedCmd.id,
        commande_ref: selectedCmd.reference,
        types_changement: selectedTypes,
        message: message.trim(),
        image_url: imageUrl,
        auteur_id: session?.user.id ?? null,
        auteur_nom: profile?.full_name ?? '',
        auteur_role: profile?.role ?? '',
      });
      if (error) throw new Error(error.message);
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['commande_alertes_changement'] });
      qc.invalidateQueries({ queryKey: ['notifications'] });
      setMessage('');
      setImageFile(null);
      setImagePreview(null);
      setSelectedTypes(['logo']);
      toast('Alerte de changement envoyée au Responsable Impression et à la Presse en charge ✔', 'ok');
    },
    onError: (e: Error) => toast(e.message, 'err'),
  });

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    sendAlerte.mutate();
  }

  return (
    <div className="flex flex-col gap-4 pb-8">
      <PageTitle>Alertes de changement commande</PageTitle>

      {canCreate && (
        <Card className="border-l-4 border-l-brand p-4">
          <form onSubmit={onSubmit} className="flex flex-col gap-3.5">
            <div>
              <h2 className="font-serif text-base font-bold text-ink">
                Signaler un changement sur une commande
              </h2>
              <p className="mt-0.5 text-xs text-gray-600">
                L&apos;alerte est envoyée au <strong>Responsable Impression</strong> et à la <strong>Presse en charge</strong>.
                Elle reste visible sur la commande et <strong>ne modifie pas automatiquement la commande</strong>.
              </p>
            </div>

            {/* Sélection commande avec filtre par référence / client / téléphone */}
            <div className="flex flex-col gap-1.5">
              <label className="text-xs font-bold text-ink">1. Commande concernée *</label>
              <Input
                type="search"
                placeholder="Filtrer par référence commande, nom ou numéro client…"
                value={cmdSearch}
                onChange={(e) => setCmdSearch(e.target.value)}
                className="!min-h-[40px] text-xs"
              />
              {selectedCmd ? (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-brand bg-red-50/60 px-3 py-2 text-xs">
                  <div>
                    <span className="rounded bg-ink px-2 py-0.5 font-mono font-bold text-white">
                      {selectedCmd.reference}
                    </span>{' '}
                    <strong className="text-ink">{selectedCmd.clients?.nom ?? 'Client'}</strong>
                    {selectedCmd.clients?.telephone && (
                      <span className="ml-2 text-gray-600">📞 {selectedCmd.clients.telephone}</span>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => setSelectedCmdId('')}
                    className="text-xs font-bold text-brand underline"
                  >
                    Changer
                  </button>
                </div>
              ) : (
                <div className="max-h-48 overflow-y-auto rounded-lg border border-gray-200 bg-white divide-y divide-gray-100">
                  {filteredCommandes.length === 0 ? (
                    <div className="p-3 text-center text-xs text-gray-500">Aucune commande trouvée.</div>
                  ) : (
                    filteredCommandes.map((c) => (
                      <button
                        key={c.id}
                        type="button"
                        onClick={() => setSelectedCmdId(c.id)}
                        className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-xs hover:bg-surface"
                      >
                        <div className="min-w-0 flex-1 truncate">
                          <span className="rounded bg-ink px-1.5 py-0.5 font-mono text-[11px] font-bold text-white">
                            {c.reference}
                          </span>{' '}
                          <span className="font-semibold text-ink">{c.clients?.nom ?? 'Client'}</span>
                        </div>
                        {c.clients?.telephone && (
                          <span className="shrink-0 text-[11px] text-gray-500">{c.clients.telephone}</span>
                        )}
                      </button>
                    ))
                  )}
                </div>
              )}
            </div>

            {/* Types de changement */}
            <div className="flex flex-col gap-1.5">
              <label className="text-xs font-bold text-ink">2. Nature du changement *</label>
              <div className="flex flex-wrap gap-1.5">
                {TYPES_OPTIONS.map((opt) => {
                  const active = selectedTypes.includes(opt.value);
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() => toggleType(opt.value)}
                      className={`min-h-[36px] rounded-full border px-3 text-xs font-bold transition-colors ${
                        active
                          ? 'border-brand bg-brand text-white shadow-sm'
                          : 'border-gray-300 bg-white text-ink hover:border-brand'
                      }`}
                    >
                      {opt.icon} {opt.label}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Message */}
            <div className="flex flex-col gap-1">
              <label className="text-xs font-bold text-ink">3. Détails du changement *</label>
              <textarea
                rows={3}
                value={message}
                onChange={(e) => setMessage(e.target.value)}
                placeholder="Ex : Le client a modifié le logo dos (nouvelle version en pièce jointe), ou couleur passée en bleu marine…"
                required
                className="w-full rounded-lg border border-gray-300 px-3 py-2 text-xs focus:border-brand focus:outline-none"
              />
            </div>

            {/* Fichier logo / image facultatif */}
            <div className="flex flex-col gap-1.5">
              <label className="text-xs font-bold text-ink">
                4. Fichier logo / image (facultatif){' '}
                <span className="font-normal text-gray-500">(.ai, .pdf, .psd, .png, .jpg, .jpeg, .svg, .eps)</span>
              </label>
              <div className="flex flex-wrap items-center gap-2">
                <input
                  type="file"
                  accept={ACCEPTED_LOGO_FORMATS}
                  onChange={(e) => handleFileChange(e.target.files?.[0] ?? null)}
                  className="text-xs text-gray-700"
                />
                {imageFile && (
                  <div className="flex items-center gap-2 rounded-lg border border-gray-200 bg-surface p-1.5">
                    {imagePreview ? (
                      <img src={imagePreview} alt="Aperçu" className="h-12 w-12 rounded object-cover" />
                    ) : (
                      <div className="flex h-12 w-12 items-center justify-center rounded border border-gray-200 bg-white font-mono text-[10px] font-bold text-ink">
                        .{(imageFile.name.split('.').pop() || 'FILE').toUpperCase()}
                      </div>
                    )}
                    <span className="max-w-[160px] truncate text-[11px] font-semibold text-ink">{imageFile.name}</span>
                    <button
                      type="button"
                      onClick={() => handleFileChange(null)}
                      className="text-xs font-bold text-brand underline"
                    >
                      Retirer
                    </button>
                  </div>
                )}
              </div>
            </div>

            <div className="flex justify-end">
              <Btn
                type="submit"
                disabled={sendAlerte.isPending || !selectedCmdId || !message.trim()}
                className="!min-h-[44px] px-5 text-xs font-bold"
              >
                {sendAlerte.isPending ? 'Envoi…' : '⚠ Envoyer l’alerte de changement'}
              </Btn>
            </div>
          </form>
        </Card>
      )}

      {/* Liste des alertes envoyées & suivi des confirmations Vu */}
      <div className="flex flex-col gap-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-serif text-base font-bold text-ink">
            Historique des alertes ({filteredAlertes.length})
          </h2>
          <Input
            type="search"
            placeholder="Rechercher réf, message, auteur…"
            value={listSearch}
            onChange={(e) => setListSearch(e.target.value)}
            className="!min-h-[36px] w-full text-xs sm:w-64"
          />
        </div>

        {isLoading ? (
          <Spinner />
        ) : filteredAlertes.length === 0 ? (
          <Empty text="Aucune alerte de changement enregistrée." />
        ) : (
          <div className="flex flex-col gap-2.5">
            {filteredAlertes.map((a) => {
              const respVu = Boolean(a.vu_responsable_at);
              const presseVu = Boolean(a.vu_presse_at && (!a.presse_cible || a.vu_presse_role === a.presse_cible));
              return (
                <Card key={a.id} className="flex flex-col gap-2 border-l-4 border-l-amber-400 p-3 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="rounded bg-ink px-2 py-0.5 font-mono text-[11px] font-bold text-white">
                        {a.commande_ref}
                      </span>
                      {(a.types_changement ?? []).map((t) => (
                        <span key={t} className="rounded bg-brand/10 px-2 py-0.5 text-[10px] font-extrabold text-brand">
                          {TYPE_CHANGEMENT_LABELS[t] ?? t}
                        </span>
                      ))}
                    </div>
                    <span className="text-[11px] text-gray-500">
                      👤 {a.auteur_nom} ({ROLE_LABELS[a.auteur_role as AppRole] ?? a.auteur_role}) · {formatDateTime(a.created_at)}
                    </span>
                  </div>

                  <p className="whitespace-pre-wrap text-xs text-ink">{a.message}</p>

                  {a.image_url && (
                    <a href={a.image_url} target="_blank" rel="noreferrer" className="inline-flex w-fit items-center gap-2 rounded border border-gray-200 p-1 hover:border-brand">
                      <img src={a.image_url} alt="Pièce jointe" className="h-14 w-14 rounded object-cover" />
                      <span className="pr-2 text-[11px] font-semibold text-brand">Ouvrir l&apos;image</span>
                    </a>
                  )}

                  <div className="flex flex-wrap items-center gap-1.5 border-t border-gray-100 pt-1.5 text-[11px]">
                    <span className={`rounded-full px-2 py-0.5 font-bold ${respVu ? 'bg-green-100 text-green-800' : 'bg-amber-100 text-amber-900'}`}>
                      {respVu
                        ? `✔ Vu Resp. Impression (${formatDateTime(a.vu_responsable_at!)})`
                        : '⏳ Resp. Impression : non vu'}
                    </span>
                    {a.presse_cible ? (
                      <span className={`rounded-full px-2 py-0.5 font-bold ${presseVu ? 'bg-green-100 text-green-800' : 'bg-amber-100 text-amber-900'}`}>
                        {presseVu
                          ? `✔ Vu ${ROLE_LABELS[a.presse_cible]} (${formatDateTime(a.vu_presse_at!)})`
                          : `⏳ ${ROLE_LABELS[a.presse_cible]} : non vu`}
                      </span>
                    ) : (
                      <span className="rounded-full bg-gray-100 px-2 py-0.5 font-semibold text-gray-600">
                        🖨 Presse : pas encore affectée
                      </span>
                    )}
                  </div>
                </Card>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
