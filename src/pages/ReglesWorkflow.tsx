import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '../lib/supabase';
import { useProfiles } from '../lib/queries';
import { useReglesWorkflow } from '../lib/planJour';
import { ROLE_LABELS } from '../lib/constants';
import { Btn, Card, Input, PageTitle, Select, Spinner } from '../components/ui';
import { useToast } from '../components/Toast';

export default function ReglesWorkflow() {
  const qc = useQueryClient();
  const toast = useToast();
  const { data: rules = [], isLoading } = useReglesWorkflow();
  const { data: profiles = [] } = useProfiles();
  const activeUsers = profiles.filter((p) => p.actif);

  const { data: params = [] } = useQuery({
    queryKey: ['parametres_atelier'],
    queryFn: async () => {
      const { data, error } = await supabase.from('parametres_atelier').select('*');
      if (error) throw error;
      return (data ?? []) as { cle: string; valeur: string }[];
    },
  });

  const [heureDebut, setHeureDebut] = useState('08:00');
  const [delaiMin, setDelaiMin] = useState('60');
  const [heureRapport, setHeureRapport] = useState('17:30');
  const [emailRapport, setEmailRapport] = useState('');

  useEffect(() => {
    const map = Object.fromEntries(params.map((p) => [p.cle, p.valeur]));
    if (map.heure_debut_equipe) setHeureDebut(map.heure_debut_equipe);
    if (map.delai_alerte_demarrage_min) setDelaiMin(map.delai_alerte_demarrage_min);
    if (map.heure_rapport_jour) setHeureRapport(map.heure_rapport_jour);
    if (map.email_rapport !== undefined) setEmailRapport(map.email_rapport);
  }, [params]);

  const updateRule = useMutation({
    mutationFn: async ({ id, patch }: { id: string; patch: { actif?: boolean; default_assignee?: string | null } }) => {
      const { error } = await supabase.from('regles_workflow').update(patch).eq('id', id);
      if (error) throw error;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['regles_workflow'] });
      toast('Règle mise à jour', 'ok');
    },
    onError: (e: Error) => toast(e.message, 'err'),
  });

  const saveParams = useMutation({
    mutationFn: async () => {
      const rows = [
        { cle: 'heure_debut_equipe', valeur: heureDebut },
        { cle: 'delai_alerte_demarrage_min', valeur: delaiMin },
        { cle: 'heure_rapport_jour', valeur: heureRapport },
        { cle: 'email_rapport', valeur: emailRapport.trim() },
      ];
      const { error } = await supabase.from('parametres_atelier').upsert(rows, { onConflict: 'cle' });
      if (error) throw error;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['parametres_atelier'] });
      toast('Paramètres atelier enregistrés', 'ok');
    },
    onError: (e: Error) => toast(e.message, 'err'),
  });

  return (
    <div className="flex flex-col gap-4">
      <PageTitle>Règles d'enchaînement</PageTitle>

      <Card className="flex flex-col gap-3">
        <div>
          <h2 className="font-serif text-lg font-bold">Chaîne automatique</h2>
          <p className="text-xs text-gray-500">
            Lorsqu'une tâche passe à « Terminé », la tâche de l'étape suivante est créée automatiquement avec les mêmes tissu, laise, plis, images et instructions.
          </p>
        </div>

        {isLoading ? (
          <Spinner />
        ) : (
          <div className="flex flex-col gap-2">
            {rules.map((r) => {
              const targetUsers = activeUsers.filter((u) => u.role === r.to_role);
              return (
                <div key={r.id} className="flex flex-col gap-2 rounded border border-gray-200 bg-surface p-3 sm:flex-row sm:items-center sm:justify-between">
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      role="switch"
                      aria-checked={r.actif}
                      onClick={() => updateRule.mutate({ id: r.id, patch: { actif: !r.actif } })}
                      className={`min-h-[40px] min-w-[74px] rounded border px-2 text-xs font-bold ${r.actif ? 'border-green-600 bg-green-600 text-white' : 'border-gray-400 bg-white text-gray-600'}`}
                    >
                      {r.actif ? 'ACTIF' : 'INACTIF'}
                    </button>
                    <div className="text-sm font-semibold text-ink">
                      {ROLE_LABELS[r.from_role]} <span className="text-brand">→</span> {ROLE_LABELS[r.to_role]}
                    </div>
                  </div>
                  <Select
                    value={r.default_assignee ?? ''}
                    onChange={(e) => updateRule.mutate({ id: r.id, patch: { default_assignee: e.target.value || null } })}
                    className="text-xs sm:w-56"
                  >
                    <option value="">Pool « À prendre » ({ROLE_LABELS[r.to_role]})</option>
                    {(targetUsers.length ? targetUsers : activeUsers).map((u) => (
                      <option key={u.id} value={u.id}>{u.full_name}</option>
                    ))}
                  </Select>
                </div>
              );
            })}
          </div>
        )}
      </Card>

      <Card className="flex flex-col gap-3">
        <h2 className="font-serif text-lg font-bold">Alertes & Rapport automatique</h2>
        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <label className="mb-1 block text-xs font-semibold text-gray-600">Heure de début d'équipe (Africa/Tunis)</label>
            <Input type="time" value={heureDebut} onChange={(e) => setHeureDebut(e.target.value)} className="w-full" />
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold text-gray-600">Alerte si non démarrée après (minutes)</label>
            <Input type="number" min={15} max={480} value={delaiMin} onChange={(e) => setDelaiMin(e.target.value)} className="w-full" />
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold text-gray-600">Heure du bilan automatique</label>
            <Input type="time" value={heureRapport} onChange={(e) => setHeureRapport(e.target.value)} className="w-full" />
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold text-gray-600">E-mail bilan (optionnel, via Resend)</label>
            <Input type="email" placeholder="responsable@tenuepro.tn" value={emailRapport} onChange={(e) => setEmailRapport(e.target.value)} className="w-full" />
          </div>
        </div>
        <Btn onClick={() => saveParams.mutate()} disabled={saveParams.isPending}>
          {saveParams.isPending ? 'Enregistrement…' : 'Enregistrer les paramètres'}
        </Btn>
      </Card>
    </div>
  );
}
