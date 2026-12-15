import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { supabase } from '../lib/supabase';
import { useAuth } from '../lib/auth';
import { updateRow } from '../lib/offline';
import { todayDateStr, useTachesJour } from '../lib/planJour';
import { STATUT_JOUR_CLASSES, STATUT_JOUR_LABELS } from '../lib/constants';
import type { TacheJour } from '../lib/types';
import { Btn, Card, Empty, Input, PageTitle, Spinner } from '../components/ui';
import { FicheCommandeCard, type FicheHeaderData } from '../components/FicheTenuePro';
import { uploadToTaskImages } from '../components/ImagePicker';
import { useToast } from '../components/Toast';

function FicheTraceurCard({ task, userId }: { task: TacheJour; userId: string }) {
  const qc = useQueryClient();
  const toast = useToast();
  const d = task.tache_details;
  const ex = d?.extras ?? {};

  const [header, setHeader] = useState<FicheHeaderData>({
    client: ex.client_nom || task.commandes?.clients?.nom || 'Stock',
    telephone: ex.client_tel || '',
    nt_ref: ex.nt_ref || '',
    modele: task.modele || task.titre,
    date_entree: ex.date_entree || task.date,
    date_sortie: ex.date_sortie || '',
    rque: ex.remarques_trace || ex.rque || '',
    type_marquage: ex.type_marquage || '',
    date_max: ex.date_max || '',
  });
  const [tissuRef, setTissuRef] = useState(d?.tissu_ref ?? '');
  const [tissuCouleur, setTissuCouleur] = useState(d?.tissu_couleur ?? '');
  const [tissuDispo, setTissuDispo] = useState(d?.tissu_dispo_m != null ? String(d.tissu_dispo_m) : '');
  const [laize, setLaize] = useState(d?.laize_cm != null ? String(d.laize_cm) : '');
  const [conso, setConso] = useState(ex.conso_estimee ?? '');
  const [rendement, setRendement] = useState(ex.rendement ?? '');
  const [fichierUrl, setFichierUrl] = useState(ex.fichier_trace_url ?? '');
  const [uploading, setUploading] = useState(false);
  const [saving, setSaving] = useState(false);

  const isDone = task.statut === 'termine';

  async function saveFiche(nextStatut?: 'en_cours' | 'termine') {
    setSaving(true);
    try {
      const nextExtras: Record<string, string> = {
        ...ex,
        client_nom: header.client,
        client_tel: header.telephone,
        nt_ref: header.nt_ref,
        date_entree: header.date_entree,
        date_sortie: nextStatut === 'termine' ? (header.date_sortie || todayDateStr()) : header.date_sortie,
        rque: header.rque,
        remarques_trace: header.rque,
        conso_estimee: conso,
        rendement,
        fichier_trace_url: fichierUrl,
      };
      if (navigator.onLine) {
        const { error } = await supabase.from('tache_details').upsert({
          tache_id: task.id,
          tissu_ref: tissuRef.trim(),
          tissu_couleur: tissuCouleur.trim(),
          tissu_dispo_m: tissuDispo !== '' ? Number(tissuDispo) : null,
          laize_cm: laize !== '' ? Number(laize) : null,
          quantite_prevue: d?.quantite_prevue ?? 0,
          tailles: d?.tailles ?? [],
          extras: nextExtras,
        }, { onConflict: 'tache_id' });
        if (error) throw error;
      }

      if (nextStatut) {
        const patch: Record<string, unknown> = { statut: nextStatut };
        if (!task.assigne_a) patch.assigne_a = userId;
        await updateRow('taches_jour', task.id, patch);
      }

      qc.invalidateQueries({ queryKey: ['taches_jour'] });
      toast(
        nextStatut === 'termine'
          ? 'Tracé terminé → Fiche Matelassage créée automatiquement ✔'
          : 'Fiche Traceur enregistrée',
        'ok',
      );
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Erreur', 'err');
    } finally {
      setSaving(false);
    }
  }

  async function handleTraceUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploading(true);
    try {
      const url = await uploadToTaskImages(file, 'traces');
      setFichierUrl(url);
      toast('Fichier de tracé joint', 'ok');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Erreur upload', 'err');
    } finally {
      setUploading(false);
      e.target.value = '';
    }
  }

  return (
    <Card className="flex flex-col gap-3">
      <div className="flex items-center justify-between gap-2">
        <h2 className="font-serif text-base font-bold text-ink">{task.titre}</h2>
        <span className={`rounded border px-2 py-0.5 text-xs font-semibold ${STATUT_JOUR_CLASSES[task.statut]}`}>
          {STATUT_JOUR_LABELS[task.statut]}
        </span>
      </div>

      {/* Bloc Commande | Quantité | Photo (identique aux fiches Tenue Pro) */}
      <FicheCommandeCard
        client={header.client}
        telephone={header.telephone}
        typeMarquage={header.type_marquage}
        dateMax={header.date_max}
        modele={header.modele}
        tailles={d?.tailles}
        images={task.task_images}
      />

      {/* Champs Fiche Tracé */}
      <div className="grid grid-cols-2 gap-2 rounded border border-gray-300 bg-surface/50 p-3 text-xs sm:grid-cols-3">
        <div>
          <label className="text-[10px] font-bold text-brand">N°T/Ref (Tracé)</label>
          <Input disabled={isDone} value={header.nt_ref} onChange={(e) => setHeader({ ...header, nt_ref: e.target.value })} placeholder="Ex: T-2026-14" className="mt-0.5 !min-h-[40px] w-full text-xs" />
        </div>
        <div>
          <label className="text-[10px] font-bold text-brand">Tissu (réf.)</label>
          <Input disabled={isDone} value={tissuRef} onChange={(e) => setTissuRef(e.target.value)} placeholder="ABS / Crêpe…" className="mt-0.5 !min-h-[40px] w-full text-xs" />
        </div>
        <div>
          <label className="text-[10px] font-bold text-brand">Couleur</label>
          <Input disabled={isDone} value={tissuCouleur} onChange={(e) => setTissuCouleur(e.target.value)} placeholder="Marron / Noir…" className="mt-0.5 !min-h-[40px] w-full text-xs" />
        </div>
        <div>
          <label className="text-[10px] font-bold text-brand">Laize (cm)</label>
          <Input disabled={isDone} type="number" step="0.5" value={laize} onChange={(e) => setLaize(e.target.value)} placeholder="150" className="mt-0.5 !min-h-[40px] w-full text-xs" />
        </div>
        <div>
          <label className="text-[10px] font-bold text-brand">Tissu dispo (m)</label>
          <Input disabled={isDone} type="number" step="0.1" value={tissuDispo} onChange={(e) => setTissuDispo(e.target.value)} placeholder="m" className="mt-0.5 !min-h-[40px] w-full text-xs" />
        </div>
        <div>
          <label className="text-[10px] font-bold text-brand">Conso / Rendement</label>
          <div className="mt-0.5 flex gap-1">
            <Input disabled={isDone} value={conso} onChange={(e) => setConso(e.target.value)} placeholder="m" className="!min-h-[40px] w-1/2 text-xs" />
            <Input disabled={isDone} value={rendement} onChange={(e) => setRendement(e.target.value)} placeholder="%" className="!min-h-[40px] w-1/2 text-xs" />
          </div>
        </div>
        <div className="col-span-2 sm:col-span-3">
          <label className="text-[10px] font-bold text-brand">Rque (Remarques de tracé)</label>
          <Input disabled={isDone} value={header.rque} onChange={(e) => setHeader({ ...header, rque: e.target.value })} placeholder="Remarques pour le matelassage…" className="mt-0.5 !min-h-[40px] w-full text-xs" />
        </div>
      </div>

      {/* Fichier de tracé (PDF / image) */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        {fichierUrl ? (
          <a href={fichierUrl} target="_blank" rel="noreferrer" className="text-xs font-semibold text-brand underline">
            📎 Ouvrir le fichier de tracé
          </a>
        ) : (
          <span className="text-xs text-gray-400">Aucun fichier de tracé joint</span>
        )}
        {!isDone && (
          <label className="cursor-pointer rounded border border-dashed border-gray-400 px-3 py-2 text-xs font-semibold text-ink hover:border-brand">
            {uploading ? 'Envoi…' : fichierUrl ? 'Remplacer PDF/Image' : '📎 Joindre tracé (PDF/Image)'}
            <input type="file" accept="application/pdf,image/*" className="hidden" disabled={uploading} onChange={handleTraceUpload} />
          </label>
        )}
      </div>

      {!isDone && (
        <div className="flex flex-wrap gap-2 pt-1">
          {task.statut === 'a_faire' && (
            <Btn variant="orange" disabled={saving} onClick={() => saveFiche('en_cours')} className="flex-1">
              ▶ Démarrer
            </Btn>
          )}
          <Btn variant="ghost" disabled={saving} onClick={() => saveFiche()} className="text-xs">
            💾 Enregistrer
          </Btn>
          <Btn variant="green" disabled={saving} onClick={() => saveFiche('termine')} className="flex-1">
            ✔ Terminer → Matelassage
          </Btn>
        </div>
      )}
    </Card>
  );
}

export default function Traceur() {
  const { session } = useAuth();
  const [date, setDate] = useState(() => todayDateStr());
  const { data: tasks = [], isLoading } = useTachesJour(date);
  const traceurTasks = tasks.filter((t) => t.role_cible === 'traceur');

  return (
    <div className="flex flex-col gap-4">
      <PageTitle right={<Input type="date" value={date} onChange={(e) => setDate(e.target.value)} className="!min-h-[40px] text-xs font-semibold" />}>
        Fiche Traceur
      </PageTitle>

      {isLoading ? (
        <Spinner />
      ) : !traceurTasks.length ? (
        <Empty text="Aucune fiche de tracé prévue pour cette date." />
      ) : (
        traceurTasks.map((t) => <FicheTraceurCard key={t.id} task={t} userId={session?.user.id ?? ''} />)
      )}
    </div>
  );
}
