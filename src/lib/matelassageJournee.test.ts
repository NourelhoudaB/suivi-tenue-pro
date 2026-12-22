import { describe, expect, it } from 'vitest';
import { groupMatelassageTasks, sortMatelassageTodo } from './matelassageJournee';
import type { TacheJour } from './types';

function makeTask(overrides: Partial<TacheJour> & { id: string }): TacheJour {
  return {
    date: '2026-12-22',
    role_cible: 'matelassage',
    assigne_a: 'u-mat',
    ordre_id: null,
    commande_id: null,
    modele: 'Veste Cuisine',
    titre: `Produit ${overrides.id}`,
    instructions: '',
    priorite: 'normale',
    ordre_affichage: 1,
    statut: 'a_faire',
    origine: 'manuelle',
    origine_note: '',
    tache_parent_id: null,
    reporte_depuis: null,
    echeance: null,
    started_at: null,
    finished_at: null,
    created_by: 'u-mgr',
    created_at: '2026-12-22T08:00:00Z',
    updated_at: '2026-12-22T08:00:00Z',
    tache_details: {
      tache_id: overrides.id,
      tissu_ref: 'Gabardine',
      tissu_couleur: 'Noir',
      tissu_dispo_m: 40,
      laize_cm: 150,
      nb_plis: 12,
      fournisseur: '',
      longueur_matelas: null,
      lot: '',
      tailles: [{ taille: 'M', quantite: 10 }, { taille: 'L', quantite: 10 }],
      quantite_prevue: 20,
      extras: { commande_ref: `CMD-${overrides.id}` },
    },
    ...overrides,
  };
}

describe('groupMatelassageTasks', () => {
  const baseOpts = {
    mode: 'jour' as const,
    date: '2026-12-22',
    dateFrom: '2026-12-16',
    dateTo: '2026-12-22',
    today: '2026-12-22',
  };

  it('gère 0 tâche proprement', () => {
    const res = groupMatelassageTasks([], baseOpts);
    expect(res.enCours).toHaveLength(0);
    expect(res.aFaireAujourdhui).toHaveLength(0);
    expect(res.enRetard).toHaveLength(0);
    expect(res.terminees).toHaveLength(0);
  });

  it('gère 1 tâche envoyée aujourd’hui dans "À faire aujourd’hui"', () => {
    const t = makeTask({ id: '1', date: '2026-12-22', statut: 'a_faire' });
    const res = groupMatelassageTasks([t], baseOpts);
    expect(res.aFaireAujourdhui.map((x) => x.id)).toEqual(['1']);
    expect(res.enCours).toHaveLength(0);
    expect(res.enRetard).toHaveLength(0);
    expect(res.terminees).toHaveLength(0);
  });

  it('place les tâches du jour au-dessus des anciennes (qui vont dans En retard), même si updated_at est aujourd’hui', () => {
    const oldTaskUpdatedToday = makeTask({
      id: 'old',
      date: '2026-12-19',
      statut: 'a_faire',
      origine: 'automatique',
      ordre_affichage: -100,
      created_at: '2026-12-19T09:00:00Z',
      updated_at: '2026-12-22T10:30:00Z',
      last_update_at: '2026-12-22T10:30:00Z',
    });
    const todayTask = makeTask({
      id: 'today',
      date: '2026-12-22',
      statut: 'a_faire',
      origine: 'manuelle',
      ordre_affichage: 50,
      created_at: '2026-12-22T09:15:00Z',
    });

    const res = groupMatelassageTasks([oldTaskUpdatedToday, todayTask], baseOpts);
    expect(res.aFaireAujourdhui.map((x) => x.id)).toEqual(['today']);
    expect(res.enRetard.map((x) => x.id)).toEqual(['old']);
  });

  it('trie "À faire aujourd’hui" : urgentes d’abord, puis heure d’envoi la plus récente en premier', () => {
    const tNormalOld = makeTask({ id: 'n-old', priorite: 'normale', created_at: '2026-12-22T07:30:00Z' });
    const tNormalNew = makeTask({ id: 'n-new', priorite: 'normale', created_at: '2026-12-22T10:00:00Z' });
    const tUrgOld = makeTask({ id: 'u-old', priorite: 'haute', created_at: '2026-12-22T08:00:00Z' });
    const tUrgNew = makeTask({ id: 'u-new', priorite: 'haute', created_at: '2026-12-22T09:30:00Z' });

    const sorted = sortMatelassageTodo([tNormalOld, tUrgOld, tNormalNew, tUrgNew]);
    expect(sorted.map((x) => x.id)).toEqual(['u-new', 'u-old', 'n-new', 'n-old']);
  });

  it('épingle une tâche démarrée dans "En cours" même si envoyée un jour précédent, sans doublon dans les listes dessous', () => {
    const startedOld = makeTask({
      id: 'started-old',
      date: '2026-12-20',
      statut: 'en_cours',
      started_at: '2026-12-22T08:10:00Z',
    });
    const startedToday = makeTask({
      id: 'started-today',
      date: '2026-12-22',
      statut: 'en_cours',
      started_at: '2026-12-22T09:00:00Z',
    });

    const res = groupMatelassageTasks([startedOld, startedToday], baseOpts);
    expect(res.enCours.map((x) => x.id)).toEqual(['started-old', 'started-today']);
    expect(res.aFaireAujourdhui).toHaveLength(0);
    expect(res.enRetard).toHaveLength(0);
    expect(res.terminees).toHaveLength(0);
  });

  it('place une tâche d’un jour précédent terminée aujourd’hui dans "Terminées aujourd’hui"', () => {
    const finishedToday = makeTask({
      id: 'fin',
      date: '2026-12-18',
      statut: 'termine',
      started_at: '2026-12-22T08:00:00Z',
      finished_at: '2026-12-22T09:45:00Z',
    });

    const res = groupMatelassageTasks([finishedToday], baseOpts);
    expect(res.terminees.map((x) => x.id)).toEqual(['fin']);
    expect(res.enRetard).toHaveLength(0);
    expect(res.enCours).toHaveLength(0);
  });

  it('gère 30 tâches réparties sur toutes les sections sans perte ni doublon', () => {
    const tasks: TacheJour[] = [];
    for (let i = 0; i < 30; i++) {
      if (i < 2) {
        tasks.push(makeTask({ id: `ec-${i}`, date: i === 0 ? '2026-12-20' : '2026-12-22', statut: 'en_cours', started_at: `2026-12-22T08:0${i}:00Z` }));
      } else if (i < 14) {
        tasks.push(makeTask({
          id: `td-${i}`,
          date: '2026-12-22',
          statut: 'a_faire',
          priorite: i % 4 === 0 ? 'haute' : 'normale',
          created_at: `2026-12-22T08:${String(i).padStart(2, '0')}:00Z`,
        }));
      } else if (i < 24) {
        tasks.push(makeTask({
          id: `rt-${i}`,
          date: '2026-12-20',
          statut: i === 23 ? 'bloque' : 'a_faire',
          created_at: `2026-12-20T08:${String(i).padStart(2, '0')}:00Z`,
        }));
      } else {
        tasks.push(makeTask({
          id: `dn-${i}`,
          date: '2026-12-22',
          statut: 'termine',
          finished_at: `2026-12-22T09:${String(i).padStart(2, '0')}:00Z`,
        }));
      }
    }

    const res = groupMatelassageTasks(tasks, baseOpts);
    expect(res.enCours).toHaveLength(2);
    expect(res.aFaireAujourdhui).toHaveLength(12);
    expect(res.enRetard).toHaveLength(10);
    expect(res.terminees).toHaveLength(6);

    // Vérifier qu'aucun ID n'apparaît dans deux sections
    const allIds = [...res.enCours, ...res.aFaireAujourdhui, ...res.enRetard, ...res.terminees].map((x) => x.id);
    expect(new Set(allIds).size).toBe(30);

    // Vérifier que les urgentes sont en tête de "À faire aujourd'hui"
    const urgIdx = res.aFaireAujourdhui.map((t) => t.priorite === 'haute');
    const firstNonUrg = urgIdx.indexOf(false);
    expect(urgIdx.slice(firstNonUrg)).not.toContain(true);
  });
});
