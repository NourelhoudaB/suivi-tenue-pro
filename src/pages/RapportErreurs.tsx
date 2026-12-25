import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { supabase } from '../lib/supabase';
import { ROLE_LABELS } from '../lib/constants';
import type { AppRole } from '../lib/types';
import { Btn, Empty, PageTitle, Spinner } from '../components/ui';

type CategorieErreur =
  | 'toutes'
  | 'blocages'
  | 'commandes'
  | 'telephones'
  | 'clients'
  | 'articles'
  | 'inventaire';

interface RapportItem {
  id: string;
  categorie: Exclude<CategorieErreur, 'toutes'>;
  date: string;
  dayKey: string;
  auteur: string;
  cible: string;
  avant?: string;
  apres?: string;
  detail: string;
  motif: string;
  statut?: string;
}

const CAT_META: Record<
  Exclude<CategorieErreur, 'toutes'>,
  { label: string; short: string; icon: string; badge: string }
> = {
  blocages: {
    label: 'Blocages priorités',
    short: 'Blocages',
    icon: '🚨',
    badge: 'border border-red-200 bg-red-50 text-brand',
  },
  commandes: {
    label: 'Corrections commandes',
    short: 'Commandes',
    icon: '📦',
    badge: 'border border-blue-200 bg-blue-50 text-blue-900',
  },
  telephones: {
    label: 'Téléphones clients',
    short: 'Téléphones',
    icon: '📞',
    badge: 'border border-purple-200 bg-purple-50 text-purple-900',
  },
  clients: {
    label: 'Doublons clients',
    short: 'Doublons',
    icon: '👥',
    badge: 'border border-amber-200 bg-amber-50 text-amber-900',
  },
  articles: {
    label: 'Articles / Référentiel',
    short: 'Articles',
    icon: '🏷',
    badge: 'border border-indigo-200 bg-indigo-50 text-indigo-900',
  },
  inventaire: {
    label: 'Corrections inventaire',
    short: 'Inventaire',
    icon: '📊',
    badge: 'border border-emerald-200 bg-emerald-50 text-emerald-900',
  },
};

const CHAMP_LABELS: Record<string, string> = {
  date_livraison: 'Date livraison',
  statut_commercial: 'Statut traitement',
  statut_livraison: 'Statut livraison',
  commercial_nom: 'Commercial',
  suivi_par: 'Suivi par',
  est_urgent: 'Urgence',
  provenance: 'Provenance',
  notes: 'Notes',
  reference: 'Référence',
  quantite: 'Quantité',
  taille: 'Taille',
  couleur: 'Couleur',
};

const ENTITE_LABELS: Record<string, string> = {
  commande: 'Commande',
  commande_ligne: 'Ligne commande',
  semi_fini_stock: 'Stock semi-fini',
  modeles: 'Modèles',
  commande_lignes: 'Lignes commandes',
};

const STATUT_LABELS: Record<string, string> = {
  active: 'Actif',
  annulee: 'Annulé',
  resolu: 'Résolu',
  'résolu': 'Résolu',
  'en cours': 'En cours',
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

function formatDayHeading(dayKey: string): string {
  const d = new Date(`${dayKey}T12:00:00`);
  if (Number.isNaN(d.getTime())) return dayKey;
  return d.toLocaleDateString('fr-FR', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });
}

function formatTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
}

function clip(val: string | null | undefined, max = 90): string {
  const s = (val ?? '').trim();
  if (!s) return '—';
  return s.length > max ? `${s.slice(0, max)}…` : s;
}

const PAGE_SIZE = 30;

export default function RapportErreurs() {
  const [mois, setMois] = useState(currentMonthStr);
  const [catFilter, setCatFilter] = useState<CategorieErreur>('toutes');
  const [search, setSearch] = useState('');
  const [visibleLimit, setVisibleLimit] = useState(PAGE_SIZE);
  const [collapsedDays, setCollapsedDays] = useState<Set<string>>(() => new Set());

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
        const entLbl = ENTITE_LABELS[r.entite] ?? r.entite;
        const champLbl = r.champ ? (CHAMP_LABELS[r.champ] ?? r.champ) : '';
        const actionLbl = r.action === 'suppression' ? 'Suppression' : r.action === 'modification' ? 'Modification' : r.action;
        out.push({
          id: `cmd-${r.id}`,
          categorie: 'commandes',
          date: r.created_at,
          dayKey: r.created_at.slice(0, 10),
          auteur: 'Équipe',
          cible: champLbl ? `${entLbl} · ${champLbl}` : entLbl,
          avant: clip(r.ancienne_valeur),
          apres: clip(r.nouvelle_valeur),
          detail: `${actionLbl}`,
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
          dayKey: r.created_at.slice(0, 10),
          auteur: r.auteur_nom || 'Responsable stock',
          cible: `${r.article}${r.couleur ? ` · ${r.couleur}` : ''}${r.taille ? ` · T.${r.taille}` : ''}`,
          avant: r.ancien_stock_final != null ? `${r.ancien_stock_final} pcs` : '—',
          apres: r.nouveau_stock_final != null ? `${r.nouveau_stock_final} pcs` : '—',
          detail: `Stock final (${r.date_inventaire})`,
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
        const secoursChanged = (r.ancien_secours ?? '') !== (r.nouveau_secours ?? '');
        out.push({
          id: `tel-${r.id}`,
          categorie: 'telephones',
          date: r.created_at,
          dayKey: r.created_at.slice(0, 10),
          auteur: r.auteur_nom || 'Système',
          cible: r.client_nom || 'Client',
          avant: r.ancien_telephone ?? '—',
          apres: r.nouveau_telephone ?? '—',
          detail: secoursChanged
            ? `${r.action} · Secours : ${r.ancien_secours ?? '—'} → ${r.nouveau_secours ?? '—'}`
            : r.action,
          motif: r.motif || '',
          statut: STATUT_LABELS[r.statut] ?? r.statut,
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
          dayKey: r.created_at.slice(0, 10),
          auteur: 'Ordo / Manager',
          cible: r.target_client_nom_apres || r.target_client_nom_avant || r.source_client_nom || 'Client',
          avant: r.source_client_nom ?? r.target_client_nom_avant ?? '—',
          apres: r.target_client_nom_apres ?? '—',
          detail: r.type_operation === 'fusion' ? 'Fusion doublon' : r.type_operation,
          motif: '',
          statut: STATUT_LABELS[r.statut] ?? r.statut,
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
          dayKey: r.created_at.slice(0, 10),
          auteur: 'Référentiel',
          cible: ENTITE_LABELS[r.table_cible] ?? r.table_cible,
          avant: clip(r.ancien_nom),
          apres: clip(r.nouveau_nom),
          detail: 'Normalisation article',
          motif: '',
          statut: STATUT_LABELS[r.statut] ?? r.statut,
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
          dayKey: r.created_at.slice(0, 10),
          auteur: `${r.auteur_nom || 'Service'} (${ROLE_LABELS[r.service_role] ?? r.service_role})`,
          cible: r.missions_jour
            ? `#${r.missions_jour.priorite_rang} · ${r.missions_jour.commande_ref} (${r.missions_jour.client_nom})`
            : 'Commande prioritaire',
          detail: r.categorie_probleme || 'Blocage signalé',
          motif: r.motif || '',
          statut: r.resolu ? 'Résolu' : 'En cours',
        });
      }

      out.sort((a, b) => b.date.localeCompare(a.date));
      return out;
    },
  });

  const countsByCat = useMemo(() => {
    const map: Record<Exclude<CategorieErreur, 'toutes'>, number> = {
      blocages: 0,
      commandes: 0,
      telephones: 0,
      clients: 0,
      articles: 0,
      inventaire: 0,
    };
    for (const it of items) map[it.categorie] += 1;
    return map;
  }, [items]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return items.filter((it) => {
      if (catFilter !== 'toutes' && it.categorie !== catFilter) return false;
      if (!q) return true;
      return `${it.cible} ${it.detail} ${it.avant ?? ''} ${it.apres ?? ''} ${it.motif} ${it.auteur}`
        .toLowerCase()
        .includes(q);
    });
  }, [items, catFilter, search]);

  const visibleItems = useMemo(() => filtered.slice(0, visibleLimit), [filtered, visibleLimit]);

  const groupedByDay = useMemo(() => {
    const map = new Map<string, RapportItem[]>();
    for (const it of visibleItems) {
      const list = map.get(it.dayKey);
      if (list) list.push(it);
      else map.set(it.dayKey, [it]);
    }
    return [...map.entries()];
  }, [visibleItems]);

  function toggleDay(dayKey: string) {
    setCollapsedDays((prev) => {
      const next = new Set(prev);
      if (next.has(dayKey)) next.delete(dayKey);
      else next.add(dayKey);
      return next;
    });
  }

  function exportCsv() {
    const header = ['Date', 'Catégorie', 'Auteur', 'Cible', 'Détail', 'Avant', 'Après', 'Motif', 'Statut'];
    const rows = filtered.map((it) => [
      new Date(it.date).toLocaleString('fr-FR'),
      CAT_META[it.categorie].label,
      it.auteur,
      it.cible,
      it.detail,
      it.avant ?? '',
      it.apres ?? '',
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
    <div className="flex flex-col gap-5 pb-6">
      <PageTitle
        right={
          <div className="flex items-center gap-2">
            <input
              type="month"
              value={mois}
              onChange={(e) => {
                setMois(e.target.value);
                setVisibleLimit(PAGE_SIZE);
              }}
              aria-label="Choisir le mois"
              className="min-h-[38px] rounded-lg border border-gray-300 bg-white px-3 text-xs font-semibold text-ink"
            />
            <Btn variant="ghost" onClick={exportCsv} disabled={filtered.length === 0} className="!min-h-[38px] text-xs">
              ⬇ Export CSV
            </Btn>
          </div>
        }
      >
        Rapport mensuel des erreurs
      </PageTitle>

      {/* Synthèse aérée en grille 2x3 */}
      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
        {(Object.keys(CAT_META) as Exclude<CategorieErreur, 'toutes'>[]).map((k) => {
          const active = catFilter === k;
          const count = countsByCat[k];
          const meta = CAT_META[k];
          return (
            <button
              key={k}
              type="button"
              onClick={() => {
                setCatFilter(active ? 'toutes' : k);
                setVisibleLimit(PAGE_SIZE);
              }}
              className={`flex items-center justify-between gap-2 rounded-xl border px-3.5 py-3 text-left transition-all ${
                active
                  ? 'border-brand bg-red-50/70 ring-1 ring-brand'
                  : 'border-gray-200 bg-white hover:border-gray-400'
              }`}
            >
              <div className="min-w-0">
                <div className="text-xs font-semibold text-gray-600">
                  {meta.icon} {meta.short}
                </div>
                <div className="mt-0.5 text-2xl font-extrabold leading-none text-ink">{count}</div>
              </div>
              {active && (
                <span className="rounded-full bg-brand px-2 py-0.5 text-[10px] font-bold text-white">
                  Actif
                </span>
              )}
            </button>
          );
        })}
      </div>

      {/* Barre de recherche simple et claire */}
      <div className="flex flex-wrap items-center gap-2 rounded-xl border border-gray-200 bg-white p-2.5">
        <input
          type="search"
          value={search}
          onChange={(e) => {
            setSearch(e.target.value);
            setVisibleLimit(PAGE_SIZE);
          }}
          placeholder="Rechercher un client, article, auteur ou motif…"
          className="min-h-[38px] min-w-[200px] flex-1 rounded-lg border border-gray-300 bg-surface/40 px-3 text-xs text-ink focus:border-brand focus:outline-none"
        />
        <span className="px-1 text-xs font-semibold text-gray-500">
          {filtered.length} événement{filtered.length > 1 ? 's' : ''}
        </span>
        {(catFilter !== 'toutes' || search.trim() !== '') && (
          <button
            type="button"
            onClick={() => {
              setCatFilter('toutes');
              setSearch('');
              setVisibleLimit(PAGE_SIZE);
            }}
            className="min-h-[36px] rounded-lg border border-red-200 bg-red-50 px-3 text-xs font-bold text-brand hover:bg-brand hover:text-white"
          >
            ✕ Réinitialiser
          </button>
        )}
      </div>

      {/* Liste regroupée par jour, aérée et lisible */}
      {isLoading ? (
        <Spinner />
      ) : groupedByDay.length === 0 ? (
        <Empty text={`Aucune correction ou anomalie enregistrée pour ${mois}.`} />
      ) : (
        <div className="flex flex-col gap-3">
          {groupedByDay.map(([dayKey, dayItems]) => {
            const isCollapsed = collapsedDays.has(dayKey);
            return (
              <section
                key={dayKey}
                className="overflow-hidden rounded-xl border border-gray-200 bg-white shadow-sm"
              >
                <button
                  type="button"
                  onClick={() => toggleDay(dayKey)}
                  className="flex w-full items-center justify-between gap-2 border-b border-gray-100 bg-surface/70 px-4 py-2.5 text-left transition-colors hover:bg-surface"
                >
                  <span className="text-xs font-extrabold capitalize text-ink">
                    {isCollapsed ? '▸' : '▾'} 📅 {formatDayHeading(dayKey)}
                  </span>
                  <span className="rounded-full bg-white px-2.5 py-0.5 text-[11px] font-bold text-gray-600 ring-1 ring-gray-200">
                    {dayItems.length} événement{dayItems.length > 1 ? 's' : ''}
                  </span>
                </button>

                {!isCollapsed && (
                  <div className="divide-y divide-gray-100">
                    {dayItems.map((it) => {
                      const meta = CAT_META[it.categorie];
                      return (
                        <div key={it.id} className="flex flex-col gap-1.5 px-4 py-3 text-xs">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className={`rounded-md px-2 py-0.5 text-[11px] font-bold ${meta.badge}`}>
                                {meta.icon} {meta.short}
                              </span>
                              <span className="text-sm font-bold text-ink">{it.cible}</span>
                              {it.statut && (
                                <span
                                  className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                                    it.statut === 'Résolu'
                                      ? 'bg-emerald-100 text-emerald-900'
                                      : it.statut === 'En cours'
                                        ? 'bg-amber-100 text-amber-900'
                                        : 'bg-surface text-gray-600'
                                  }`}
                                >
                                  {it.statut}
                                </span>
                              )}
                            </div>
                            <span className="text-[11px] font-medium text-gray-500">
                              {it.auteur} · {formatTime(it.date)}
                            </span>
                          </div>

                          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-gray-700">
                            <span className="font-semibold text-gray-600">{it.detail}</span>
                            {(it.avant !== undefined || it.apres !== undefined) && (
                              <span className="inline-flex flex-wrap items-center gap-1.5 break-all">
                                <span className="rounded bg-surface px-1.5 py-0.5 text-gray-600 line-through">
                                  {it.avant ?? '—'}
                                </span>
                                <span className="font-bold text-gray-400">→</span>
                                <span className="rounded bg-blue-50 px-1.5 py-0.5 font-semibold text-blue-900">
                                  {it.apres ?? '—'}
                                </span>
                              </span>
                            )}
                          </div>

                          {it.motif && (
                            <div className="text-xs italic text-gray-500">
                              Motif : {it.motif}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </section>
            );
          })}

          {filtered.length > visibleLimit && (
            <div className="flex justify-center pt-1">
              <Btn
                type="button"
                variant="ghost"
                onClick={() => setVisibleLimit((n) => n + PAGE_SIZE)}
                className="!min-h-[40px] px-5 text-xs font-bold"
              >
                Afficher plus ({filtered.length - visibleLimit} restant{filtered.length - visibleLimit > 1 ? 's' : ''})
              </Btn>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
