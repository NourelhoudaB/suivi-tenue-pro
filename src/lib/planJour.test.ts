import { describe, expect, it } from 'vitest';
import {
  buildBilanCsv,
  buildWhatsAppSummary,
  computeBilanByDepartement,
  computeBilanStats,
  computeCommandeProgress,
  computeNextChainedTask,
  inferNatureProductionFromCommande,
  parsePltFiles,
  parseTaillesInput,
  requiresCompteRendu,
  resolveTaskNatureProduction,
  serializePltFiles,
  sortTachesJour,
} from './planJour';
import { calcDurationMinutes, formatTaskDuration } from './format';
import type { RegleWorkflow, TacheJour } from './types';

const RULES: RegleWorkflow[] = [
  { id: 'r0', from_role: 'modeliste', to_role: 'traceur', default_assignee: 'u-trace', actif: true, ordre_etape: 1 },
  { id: 'r1', from_role: 'traceur', to_role: 'matelassage', default_assignee: 'u-mat', actif: true, ordre_etape: 2 },
  { id: 'r2', from_role: 'matelassage', to_role: 'coupe', default_assignee: 'u-coupe', actif: true, ordre_etape: 3 },
  { id: 'r3', from_role: 'coupe', to_role: 'etiquetage', default_assignee: null, actif: true, ordre_etape: 4 },
  { id: 'r4', from_role: 'etiquetage', to_role: 'responsable_stock', default_assignee: 'u-mag', actif: false, ordre_etape: 5 },
];

const makeTask = (overrides: Partial<TacheJour> = {}): TacheJour => ({
  id: 't-1',
  date: '2026-12-15',
  role_cible: 'traceur',
  assigne_a: 'u-trace',
  ordre_id: 'o-1',
  commande_id: 'c-1',
  modele: 'Veste Chef',
  titre: 'Tracé Veste Chef',
  instructions: 'Laize 150 cm',
  priorite: 'haute',
  ordre_affichage: 1,
  statut: 'termine',
  origine: 'manuelle',
  origine_note: '',
  tache_parent_id: null,
  reporte_depuis: null,
  echeance: null,
  started_at: '2026-12-15T08:00:00Z',
  finished_at: '2026-12-15T10:00:00Z',
  created_by: 'u-mgr',
  created_at: '2026-12-15T07:00:00Z',
  updated_at: '2026-12-15T10:00:00Z',
  commandes: { reference: 'CMD-2026-001', clients: { nom: 'Hôtel Test' } },
  tache_details: {
    tache_id: 't-1',
    tissu_ref: 'ABS-240',
    tissu_couleur: 'Noir',
    tissu_dispo_m: 120,
    laize_cm: 150,
    nb_plis: 20,
    fournisseur: 'Sotex',
    longueur_matelas: 6.5,
    lot: 'LOT-1',
    tailles: [{ taille: 'M', quantite: 40 }, { taille: 'L', quantite: 60 }],
    quantite_prevue: 100,
    extras: { fichier_trace_url: 'https://example.com/trace.pdf' },
  },
  ...overrides,
});

describe('Enchaînement automatique (computeNextChainedTask)', () => {
  it('envoie directement la tâche au Traceur avec le fichier .plt quand Modéliste est Terminé', () => {
    const modTask = makeTask({
      id: 't-mod',
      role_cible: 'modeliste',
      tache_details: {
        ...makeTask().tache_details!,
        tache_id: 't-mod',
        extras: { fichier_plt_url: 'https://example.com/patron.plt', fichier_plt_nom: 'patron.plt' },
      },
    });
    const next = computeNextChainedTask(modTask, RULES);
    expect(next).not.toBeNull();
    expect(next!.role_cible).toBe('traceur');
    expect(next!.assigne_a).toBe('u-trace');
    expect(next!.origine).toBe('automatique');
    expect(next!.details.extras?.fichier_plt_url).toBe('https://example.com/patron.plt');
    expect(next!.details.extras?.ref_modeliste_tache_id).toBe('t-mod');
  });

  it('crée la tâche Matelassage quand Traceur est Terminé et copie les détails + ref tracé', () => {
    const next = computeNextChainedTask(makeTask(), RULES);
    expect(next).not.toBeNull();
    expect(next!.role_cible).toBe('matelassage');
    expect(next!.assigne_a).toBe('u-mat');
    expect(next!.origine).toBe('automatique');
    expect(next!.origine_note).toContain('Traceur');
    expect(next!.origine_note).toContain('CMD-2026-001');
    expect(next!.details.tissu_ref).toBe('ABS-240');
    expect(next!.details.laize_cm).toBe(150);
    expect(next!.details.extras?.ref_trace_tache_id).toBe('t-1');
    expect(next!.ordre_affichage).toBe(-100);
  });

  it('ne déclenche PAS d\'enchaînement si la tâche est bloquée ou non faite', () => {
    expect(computeNextChainedTask(makeTask({ statut: 'bloque' }), RULES)).toBeNull();
    expect(computeNextChainedTask(makeTask({ statut: 'non_fait' }), RULES)).toBeNull();
    expect(computeNextChainedTask(makeTask({ statut: 'en_cours' }), RULES)).toBeNull();
  });

  it('respecte les règles désactivées (actif = false)', () => {
    expect(computeNextChainedTask(makeTask({ role_cible: 'etiquetage', statut: 'termine' }), RULES)).toBeNull();
  });

  it('évite les doublons si une tâche enfant existe déjà', () => {
    expect(computeNextChainedTask(makeTask({ id: 't-1' }), RULES, ['t-1'])).toBeNull();
  });

  it('laisse assigne_a à null (pool À prendre) quand default_assignee est null', () => {
    const next = computeNextChainedTask(makeTask({ role_cible: 'coupe', statut: 'termine' }), RULES);
    expect(next?.role_cible).toBe('etiquetage');
    expect(next?.assigne_a).toBeNull();
  });
});

describe('Compte rendu obligatoire & tri', () => {
  it('exige un motif pour bloqué / non_fait et un commentaire en cas d\'écart de quantité', () => {
    expect(requiresCompteRendu('bloque', 100, null).required).toBe(true);
    expect(requiresCompteRendu('non_fait', 100, null).required).toBe(true);
    expect(requiresCompteRendu('termine', 100, 100).required).toBe(false);
    expect(requiresCompteRendu('termine', 100, 85).required).toBe(true);
  });

  it('place les tâches automatiques à faire en haut de la liste', () => {
    const manual = makeTask({ id: 'm1', origine: 'manuelle', statut: 'a_faire', ordre_affichage: 1 });
    const auto = makeTask({ id: 'a1', origine: 'automatique', statut: 'a_faire', ordre_affichage: 5 });
    const sorted = sortTachesJour([manual, auto]);
    expect(sorted[0].id).toBe('a1');
  });

  it('organise les tâches par statut : À faire en haut, En cours au milieu, Terminé en bas', () => {
    const tDone = makeTask({ id: 'done', statut: 'termine', ordre_affichage: 1 });
    const tEnCours = makeTask({ id: 'encours', statut: 'en_cours', ordre_affichage: 2 });
    const tAFaire = makeTask({ id: 'afaire', statut: 'a_faire', ordre_affichage: 3 });
    const tBloque = makeTask({ id: 'bloque', statut: 'bloque', ordre_affichage: 0 });
    const sorted = sortTachesJour([tDone, tEnCours, tAFaire, tBloque]);
    expect(sorted.map((t) => t.id)).toEqual(['afaire', 'encours', 'bloque', 'done']);
  });

  it('gère plusieurs fichiers .plt / .hpgl avec rétrocompatibilité', () => {
    const serialized = serializePltFiles([
      { url: 'https://example.com/a.plt', nom: 'dos.plt' },
      { url: 'https://example.com/b.hpgl', nom: 'devant.hpgl' },
    ]);
    expect(serialized.fichier_plt_url).toBe('https://example.com/a.plt');
    expect(serialized.fichier_plt_nom).toBe('dos.plt');
    const parsed = parsePltFiles(serialized);
    expect(parsed).toEqual([
      { url: 'https://example.com/a.plt', nom: 'dos.plt' },
      { url: 'https://example.com/b.hpgl', nom: 'devant.hpgl' },
    ]);
    expect(parsePltFiles({ fichier_plt_url: 'https://example.com/old.plt', fichier_plt_nom: 'old.plt' })).toEqual([
      { url: 'https://example.com/old.plt', nom: 'old.plt' },
    ]);
  });
});

describe('Bilan, WhatsApp, CSV & Tailles', () => {
  it('calcule correctement le taux de réalisation et les quantités', () => {
    const t1 = makeTask({ id: '1', statut: 'termine', origine: 'manuelle' });
    const t2 = makeTask({
      id: '2',
      statut: 'bloque',
      origine: 'automatique',
      comptes_rendus: [{ id: 'cr1', tache_id: '2', quantite_faite: 20, commentaire: '', probleme: 'Tissu manquant', photo_url: null, created_by: null, created_at: '' }],
    });
    const stats = computeBilanStats([t1, t2]);
    expect(stats.total).toBe(2);
    expect(stats.terminees).toBe(1);
    expect(stats.bloquees).toBe(1);
    expect(stats.autoCreees).toBe(1);
    expect(stats.tauxRealisation).toBe(50);
    expect(stats.qtePrevue).toBe(200);
    expect(stats.qteFaite).toBe(120);

    const wa = buildWhatsAppSummary('2026-12-15', [t1, t2]);
    expect(wa).toContain('50%');
    expect(wa).toContain('Tissu manquant');

    const csv = buildBilanCsv('2026-12-15', [t1, t2]);
    expect(csv).toContain('Tissu manquant');
    expect(csv).toContain('Automatique');
  });

  it('parse les tailles "M:40, L:50, XL"', () => {
    expect(parseTaillesInput('M:40, L:50, XL')).toEqual([
      { taille: 'M', quantite: 40 },
      { taille: 'L', quantite: 50 },
      { taille: 'XL', quantite: 0 },
    ]);
  });

  it('calcule et formate la durée entre Démarrer et Terminer', () => {
    expect(calcDurationMinutes('2026-12-15T08:00:00Z', '2026-12-15T09:25:00Z')).toBe(85);
    expect(formatTaskDuration('2026-12-15T08:00:00Z', '2026-12-15T09:25:00Z')).toBe('1h 25min');
    expect(formatTaskDuration('2026-12-15T08:00:00Z', '2026-12-15T08:18:00Z')).toBe('18 min');
    expect(formatTaskDuration(null, null)).toBe('—');
  });

  it('suit les branches Broderie et DTF en parallèle et indépendamment (computeCommandeProgress)', () => {
    const picage = makeTask({ role_cible: 'responsable_picage', statut: 'termine', tache_details: { ...makeTask().tache_details!, extras: { type_marquage: 'Broderie + DTF' } } });
    const broderie = makeTask({ role_cible: 'responsable_broderie', statut: 'termine', tache_details: { ...makeTask().tache_details!, extras: { type_marquage: 'Broderie + DTF' } } });
    const dtfEnCours = makeTask({ role_cible: 'responsable_impression', statut: 'en_cours', tache_details: { ...makeTask().tache_details!, extras: { type_marquage: 'Broderie + DTF' } } });

    const p1 = computeCommandeProgress([picage, broderie, dtfEnCours]);
    expect(p1.hasBothBranches).toBe(true);
    expect(p1.broderieStatut).toBe('termine');
    expect(p1.dtfStatut).toBe('en_cours');
    expect(p1.bothBranchesDone).toBe(false);

    const p2 = computeCommandeProgress([picage, broderie, { ...dtfEnCours, statut: 'termine' }]);
    expect(p2.bothBranchesDone).toBe(true);
  });

  it('segmente le bilan par département avec calcul de durée (computeBilanByDepartement)', () => {
    const t1 = makeTask({ role_cible: 'traceur', statut: 'termine', started_at: '2026-12-15T08:00:00Z', finished_at: '2026-12-15T10:00:00Z' });
    const t2 = makeTask({ id: 't-2', role_cible: 'coupe', statut: 'en_cours', started_at: null, finished_at: null });
    const depts = computeBilanByDepartement([t1, t2]);
    expect(depts).toHaveLength(2);
    expect(depts[0]).toMatchObject({ role: 'traceur', total: 1, terminees: 1, tauxRealisation: 100, totalMinutes: 120, avgMinutes: 120, timedCount: 1 });
    expect(depts[1]).toMatchObject({ role: 'coupe', total: 1, terminees: 0, tauxRealisation: 0, totalMinutes: 0, avgMinutes: null, timedCount: 0 });
  });

  it('déduit nature_production depuis les lignes de commande (Réassort stock / Personnalisée / Mixte)', () => {
    expect(inferNatureProductionFromCommande([{ type_ligne: 'standard' }])).toBe('reassort_stock');
    expect(inferNatureProductionFromCommande([{ type_ligne: 'personnalise' }])).toBe('personnalisee');
    expect(inferNatureProductionFromCommande([{ type_ligne: 'standard' }, { type_ligne: 'personnalise' }])).toBe('mixte');
    expect(inferNatureProductionFromCommande([{ type_ligne: 'personnalise' }], { reassort_stock: '1' })).toBe('reassort_stock');
    expect(inferNatureProductionFromCommande([])).toBeNull();
  });

  it('résout la nature de production avec priorité à la valeur enregistrée sur la tâche', () => {
    const explicit = makeTask({ nature_production: 'mixte' });
    expect(resolveTaskNatureProduction(explicit, [{ type_ligne: 'standard' }])).toBe('mixte');
    const inferred = makeTask({ nature_production: null });
    expect(resolveTaskNatureProduction(inferred, [{ type_ligne: 'personnalise' }])).toBe('personnalisee');
  });

  it('calcule personnalisationTerminee sur Presse 1/2/3 et Broderie', () => {
    const p1Done = makeTask({ role_cible: 'presse_1', statut: 'termine' });
    const brodEnCours = makeTask({ id: 't-b', role_cible: 'responsable_broderie', statut: 'en_cours' });
    const brodDone = makeTask({ id: 't-b2', role_cible: 'responsable_broderie', statut: 'termine' });

    expect(computeCommandeProgress([p1Done]).personnalisationTerminee).toBe(true);
    expect(computeCommandeProgress([p1Done, brodEnCours]).personnalisationTerminee).toBe(false);
    expect(computeCommandeProgress([p1Done, brodDone]).personnalisationTerminee).toBe(true);
    expect(computeCommandeProgress([makeTask({ role_cible: 'coupe', statut: 'termine' })]).personnalisationTerminee).toBe(false);
  });
});
