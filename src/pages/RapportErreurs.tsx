import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { supabase } from '../lib/supabase';
import { ROLE_LABELS } from '../lib/constants';
import type { AppRole } from '../lib/types';
import { Btn, Card, Empty, PageTitle, Spinner } from '../components/ui';

type CategorieErreur =
  | 'toutes'
  | 'commandes'
  | 'telephones'
  | 'clients'
  | 'articles'
  | 'inventaire'
  | 'blocages';

interface RapportItem {
  id: string;
  categorie: Exclude<CategorieErreur, 'toutes'>;
  date: string;
  auteur: string;
  cible: string;
  detail: string;
  motif: string;
  statut?: string;
}

const CAT_META: Record<Exclude<CategorieErreur, 'toutes'>, { label: string; badge: string }> = {
  commandes: { label: 'Corrections commandes', badge: 'bg-blue-100 text-blue-900' },
  telephones: { label: 'Téléphones clients', badge: 'bg-purple-100 text-purple-900' },
  clients: { label: 'Doublons clients', badge: 'bg-amber-100 text-amber-900' },
  articles: { label: 'Articles / Référentiel', badge: 'bg-indigo-100 text-indigo-900' },
  inventaire: { label: 'Corrections inventaire', badge: 'bg-teal-100 text-teal-900' },
  blocages: { label: 'Blocages priorités (NON)', badge: 'bg-red-100 text-brand' },
};

function currentMonthStr(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  return `${y}-${m}`;
}

function getMonthBounds(ym: string): { start: string; end: string } {
  const [yStr, mStr] = ym.split('-');
  const y = Number(yStr) || new Date().getFullYear();
  const m = Number(mStr) || new Date().getMonth() + 1;
  const start = new Date(Date.UTC(y, m - 1, 1, 0, 0, 0)).toISOString();
  const end = new Date(Date.UTC(y, m, 1, 0, 0, 0)).toISOString();
  return { start, end };
}

export default function RapportErreurs() {
  const [mois, setMois] = useState(currentMonthStr);
  const [catFilter, setCatFilter] = useState<CategorieErreur>('toutes');
  const [search, setSearch] = useState('');

  const { start, end } = useMemo(() => getMonthBounds(mois), [mois]);

  const { data: items = [], isLoading } = useQuery({
    queryKey: ['rapport_erreurs_mensuel', mois],
    queryFn: async () => {
      const [histCmd, histInv, histTel, histFus, histArt, blocages] = await Promise.all([
        supabase
          .from('historique')
          .select('id, entite, action, champ, ancienne_valeur, nouvelle_valeur, motif, created_at')
          .gte('created_at', start)
          .lt('created_at', end)
          .order('created_at', { ascending: false })
          .limit(300),
        supabase
          .from('inventaire_journalier_historique')
          .select('id, date_inventaire, section, article, couleur, taille, action, ancien_stock_final, nouveau_stock_final, motif, auteur_nom, created_at')
          .gte('created_at', start)
          .lt('created_at', end)
          .order('created_at', { ascending: false })
          .limit(300),
        supabase
          .from('client_telephones_historique')
          .select('id, client_nom, action, ancien_telephone, nouveau_telephone, ancien_secours, nouveau_secours, motif, statut, auteur_nom, created_at')
          .gte('created_at', start)
          .lt('created_at', end)
          .order('created_at', { ascending: false })
          .limit(300),
        supabase
          .from('client_fusions_historique')
          .select('id, type_operation, source_client_nom, target_client_nom_avant, target_client_nom_apres, statut, created_at')
          .gte('created_at', start)
          .lt('created_at', end)
          .order('created_at', { ascending: false })
          .limit(200),
        supabase
          .from('article_normalisation_historique')
          .select('id, table_cible, ancien_nom, nouveau_nom, statut, created_at')
          .gte('created_at', start)
          .lt('created_at', end)
          .order('created_at', { ascending: false })
          .limit(300),
        supabase
          .from('missions_jour_reponses')
          .select('id, service_role, categorie_probleme, motif, resolu, auteur_nom, created_at, missions_jour(commande_ref, client_nom, priorite_rang)')
          .eq('statut', 'non')
          .gte('created_at', start)
          .lt('created_at', end)
          .order('created_at', { ascending: false })
          .limit(300),
      ]);

      const out: RapportItem[] = [];

      for (const r of (histCmd.data ?? []) as Array<{
        id: string;
        entite: string;
        action: string;
        champ: string | null;
        ancienne_valeur: string | null;
        nouvelle_valeur: string | null;
        motif: string | null;
        created_at: string;
      }>) {
        out.push({
          id: `cmd-${r.id}`,
          categorie: 'commandes',
          date: r.created_at,
          auteur: 'Équipe',
          cible: `${r.entite}${r.champ ? ` · ${r.champ}` : ''}`,
          detail: `${r.action} : ${r.ancienne_valeur ?? '—'} → ${r.nouvelle_valeur ?? '—'}`,
          motif: r.motif ?? '',
        });
      }

      for (const r of (histInv.data ?? []) as Array<{
        id: string;
        date_inventaire: string;
        section: string;
        article: string;
        couleur: string;
        taille: string;
        action: string;
        ancien_stock_final: number | null;
        nouveau_stock_final: number | null;
        motif: string;
        auteur_nom: string;
        created_at: string;
      }>) {
        if (r.action === 'creation') continue;
        out.push({
          id: `inv-${r.id}`,
          categorie: 'inventaire',
          date: r.created_at,
          auteur: r.auteur_nom || 'Responsable stock',
          cible: `${r.article}${r.couleur ? ` · ${r.couleur}` : ''}${r.taille ? ` · ${r.taille}` : ''}`,
          detail: `Stock final : ${r.ancien_stock_final ?? '—'} → ${r.nouveau_stock_final ?? '—'} (${r.date_inventaire})`,
          motif: r.motif || '',
        });
      }

      for (const r of (histTel.data ?? []) as Array<{
        id: string;
        client_nom: string;
        action: string;
        ancien_telephone: string | null;
        nouveau_telephone: string | null;
        ancien_secours: string | null;
        nouveau_secours: string | null;
        motif: string;
        statut: string;
        auteur_nom: string;
        created_at: string;
      }>) {
        out.push({
          id: `tel-${r.id}`,
          categorie: 'telephones',
          date: r.created_at,
          auteur: r.auteur_nom || 'Système',
          cible: r.client_nom || 'Client',
          detail: `${r.action} : ${r.ancien_telephone ?? '—'} → ${r.nouveau_telephone ?? '—'} (secours : ${r.ancien_secours ?? '—'} → ${r.nouveau_secours ?? '—'})`,
          motif: r.motif || '',
          statut: r.statut,
        });
      }

      for (const r of (histFus.data ?? []) as Array<{
        id: string;
        type_operation: string;
        source_client_nom: string | null;
        target_client_nom_avant: string | null;
        target_client_nom_apres: string | null;
        statut: string;
        created_at: string;
      }>) {
        out.push({
          id: `fus-${r.id}`,
          categorie: 'clients',
          date: r.created_at,
          auteur: 'Ordo / Manager',
          cible: r.target_client_nom_apres || r.target_client_nom_avant || r.source_client_nom || 'Client',
          detail: `${r.type_operation} : ${r.source_client_nom ?? r.target_client_nom_avant ?? '—'} → ${r.target_client_nom_apres ?? '—'}`,
          motif: '',
          statut: r.statut,
        });
      }

      for (const r of (histArt.data ?? []) as Array<{
        id: string;
        table_cible: string;
        ancien_nom: string;
        nouveau_nom: string;
        statut: string;
        created_at: string;
      }>) {
        out.push({
          id: `art-${r.id}`,
          categorie: 'articles',
          date: r.created_at,
          auteur: 'Référentiel',
          cible: r.table_cible,
          detail: `${r.ancien_nom} → ${r.nouveau_nom}`,
          motif: '',
          statut: r.statut,
        });
      }

      for (const r of (blocages.data ?? []) as unknown as Array<{
        id: string;
        service_role: AppRole;
        categorie_probleme: string;
        motif: string;
        resolu: boolean;
        auteur_nom: string;
        created_at: string;
        missions_jour?: { commande_ref: string; client_nom: string; priorite_rang: number } | null;
      }>) {
        out.push({
          id: `blk-${r.id}`,
          categorie: 'blocages',
          date: r.created_at,
          auteur: `${r.auteur_nom || 'Service'} (${ROLE_LABELS[r.service_role] ?? r.service_role})`,
          cible: r.missions_jour
            ? `#${r.missions_jour.priorite_rang} · ${r.missions_jour.commande_ref} (${r.missions_jour.client_nom})`
            : 'Commande prioritaire',
          detail: r.categorie_probleme || 'Blocage signalé',
          motif: r.motif || '',
          statut: r.resolu ? 'résolu' : 'en cours',
        });
      }

      out.sort((a, b) => b.date.localeCompare(a.date));
      return out;
    },
  });

  const countsByCat = useMemo(() => {
    const map: Record<Exclude<CategorieErreur, 'toutes'>, number> = {
      commandes: 0,
      telephones: 0,
      clients: 0,
      articles: 0,
      inventaire: 0,
      blocages: 0,
    };
    for (const it of items) map[it.categorie] += 1;
    return map;
  }, [items]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return items.filter((it) => {
      if (catFilter !== 'toutes' && it.categorie !== catFilter) return false;
      if (!q) return true;
      return `${it.cible} ${it.detail} ${it.motif} ${it.auteur}`.toLowerCase().includes(q);
    });
  }, [items, catFilter, search]);

  function exportCsv() {
    const header = ['Date', 'Catégorie', 'Auteur', 'Cible', 'Détail', 'Motif', 'Statut'];
    const rows = filtered.map((it) => [
      new Date(it.date).toLocaleString('fr-FR'),
      CAT_META[it.categorie].label,
      it.auteur,
      it.cible,
      it.detail,
      it.motif,
      it.statut ?? '',
    ]);
    const csv = [header, ...rows]
      .map((row) => row.map((cell) => `"${String(cell).replace(/"/g, '""')}"`).join(';'))
      .join('\n');
    const blob = new Blob(['\uFEFF' + csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `rapport-erreurs-${mois}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div className="flex flex-col gap-4">
      <PageTitle
        right={
          <div className="flex items-center gap-2">
            <input
              type="month"
              value={mois}
              onChange={(e) => setMois(e.target.value)}
              className="min-h-[38px] rounded-md border border-gray-300 bg-white px-2.5 text-xs font-semibold text-ink"
            />
            <Btn variant="ghost" onClick={exportCsv} disabled={filtered.length === 0} className="!min-h-[38px] text-xs">
              ⬇ CSV
            </Btn>
          </div>
        }
      >
        Rapport mensuel des erreurs &amp; corrections
      </PageTitle>

      {/* Cartes KPI par catégorie */}
      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-6">
        {(Object.keys(CAT_META) as Exclude<CategorieErreur, 'toutes'>[]).map((k) => {
          const active = catFilter === k;
          return (
            <button
              key={k}
              type="button"
              onClick={() => setCatFilter(active ? 'toutes' : k)}
              className={`flex flex-col items-start rounded-xl border p-3 text-left transition-all ${
                active ? 'border-brand bg-red-50/60 ring-1 ring-brand' : 'border-gray-200 bg-white hover:border-gray-300'
              }`}
            >
              <span className="text-2xl font-bold text-ink">{countsByCat[k]}</span>
              <span className="mt-0.5 text-[11px] font-semibold text-gray-600">{CAT_META[k].label}</span>
            </button>
          );
        })}
      </div>

      {/* Filtre recherche + reset */}
      <div className="flex flex-wrap items-center gap-2">
        <input
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Filtrer par client, article, auteur ou motif…"
          className="min-h-[40px] flex-1 rounded-lg border border-gray-300 bg-white px-3 text-xs"
        />
        {catFilter !== 'toutes' && (
          <button
            type="button"
            onClick={() => setCatFilter('toutes')}
            className="min-h-[40px] rounded-lg border border-gray-300 bg-white px-3 text-xs font-semibold text-ink hover:border-brand"
          >
            Afficher tout ({items.length})
          </button>
        )}
      </div>

      {isLoading ? (
        <Spinner />
      ) : filtered.length === 0 ? (
        <Empty text={`Aucune correction ou anomalie enregistrée pour ${mois}.`} />
      ) : (
        <div className="flex flex-col gap-2">
          {filtered.map((it) => (
            <Card key={it.id} className="flex flex-col gap-1 p-3 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className={`rounded px-2 py-0.5 text-[10px] font-bold ${CAT_META[it.categorie].badge}`}>
                    {CAT_META[it.categorie].label}
                  </span>
                  <strong className="text-ink">{it.cible}</strong>
                  {it.statut && (
                    <span className="rounded bg-gray-100 px-1.5 py-0.5 text-[10px] font-semibold text-gray-600">
                      {it.statut}
                    </span>
                  )}
                </div>
                <span className="text-[11px] text-gray-500">
                  {it.auteur} · {new Date(it.date).toLocaleString('fr-FR')}
                </span>
              </div>
              <div className="text-[11px] text-gray-800">{it.detail}</div>
              {it.motif && <div className="text-[11px] italic text-gray-500">Motif : {it.motif}</div>}
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}
