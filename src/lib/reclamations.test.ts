import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  canTransitionReclamation,
  checkRestesAndSplit,
  computeReclamationStats,
  matchCatalogueImage,
} from './reclamations';
import type { CatalogueProduit, Reclamation } from './types';

describe('Vérification stock Restes & découpage automatique (checkRestesAndSplit)', () => {
  it('cas 1 : stock suffisant → tâche MAGASIN uniquement, reste décrémenté, statut validee', () => {
    const plan = checkRestesAndSplit(
      12,
      [{ id: 'l1', article: 'Patte', couleur: 'Bleu marine', quantite_manquante: 4 }],
      [{ article: 'Patte', couleur: 'Bleu marine', quantite: 6 }],
    );
    expect(plan.nextStatut).toBe('validee');
    expect(plan.magasinTasks).toHaveLength(1);
    expect(plan.magasinTasks[0]).toMatchObject({
      role_cible: 'magasin_expedition',
      quantite: 4,
      origine: 'automatique',
      origine_note: 'Réclamation sous-traitant #12',
    });
    expect(plan.coupeTasks).toHaveLength(0);
    expect(plan.lines[0].coverage).toBe('suffisant');
    expect(plan.remainingRestes.find((r) => r.couleur === 'bleu marine')?.quantite).toBe(2);
  });

  it('cas 2 : stock insuffisant (0 en reste) → tâche COUPE uniquement, statut en_coupe', () => {
    const plan = checkRestesAndSplit(
      13,
      [{ id: 'l1', article: 'Patte', couleur: 'Marron', quantite_manquante: 8 }],
      [{ article: 'Patte', couleur: 'Bleu marine', quantite: 6 }],
    );
    expect(plan.nextStatut).toBe('en_coupe');
    expect(plan.magasinTasks).toHaveLength(0);
    expect(plan.coupeTasks).toHaveLength(1);
    expect(plan.coupeTasks[0]).toMatchObject({
      role_cible: 'coupe',
      quantite: 8,
      origine: 'automatique',
      origine_note: 'Réclamation sous-traitant #13',
    });
    expect(plan.lines[0].coverage).toBe('insuffisant');
  });

  it('cas 3 : cas mixte (reste partiel + manquant + quantité à confirmer) → split Magasin + Coupe', () => {
    const plan = checkRestesAndSplit(
      14,
      [
        { id: 'l1', article: 'Patte', couleur: 'Bleu marine', quantite_manquante: 4 },
        { id: 'l2', article: 'Patte', couleur: 'Noir', quantite_manquante: 4 },
        { id: 'l3', article: 'Patte', couleur: 'Beige', quantite_manquante: null },
      ],
      [
        { article: 'Patte', couleur: 'Bleu marine', quantite: 6 },
        { article: 'Patte', couleur: 'Noir', quantite: 2 },
      ],
    );
    expect(plan.nextStatut).toBe('en_coupe');
    // Bleu marine : 4 depuis reste ; Noir : 2 depuis reste + 2 à couper ; Beige : à confirmer
    expect(plan.magasinTasks).toHaveLength(2);
    expect(plan.coupeTasks).toHaveLength(1);
    expect(plan.coupeTasks[0].quantite).toBe(2);
    expect(plan.lines[0].coverage).toBe('suffisant');
    expect(plan.lines[1].coverage).toBe('partiel');
    expect(plan.lines[2].coverage).toBe('a_confirmer');
  });
});

describe('Transitions de statut par rôle (jamais par nom)', () => {
  it('autorise responsable/admin à valider, et étiquetage à envoyer & clôturer', () => {
    expect(canTransitionReclamation('signalee', 'validee', ['responsable'])).toBe(true);
    expect(canTransitionReclamation('signalee', 'en_coupe', ['admin'])).toBe(true);
    expect(canTransitionReclamation('signalee', 'validee', ['etiquetage'])).toBe(false);
    expect(canTransitionReclamation('prete', 'envoyee', ['etiquetage'])).toBe(true);
    expect(canTransitionReclamation('envoyee', 'cloturee', ['etiquetage'])).toBe(true);
    expect(canTransitionReclamation('prete', 'envoyee', ['commercial'])).toBe(false);
    // Multi-rôles : un compte ayant étiquetage + responsable peut valider et envoyer
    expect(canTransitionReclamation('signalee', 'validee', ['etiquetage', 'responsable'])).toBe(true);
    expect(canTransitionReclamation('prete', 'envoyee', ['etiquetage', 'responsable'])).toBe(true);
  });
});

describe('Catalogue match & statistiques Réclamations', () => {
  it('associe un produit du catalogue par mot-clé et calcule le top manquants', () => {
    const produits: CatalogueProduit[] = [
      { id: '1', titre: 'Veste Chef Patte Officier', handle: 'veste-patte', image_url: 'https://img/1.jpg', url: '', prix: '', collection: '', synced_at: '' },
    ];
    expect(matchCatalogueImage('Patte', produits)?.id).toBe('1');

    const recs: Reclamation[] = [{
      id: 'r1', numero: 1, sous_traitant_id: 's1', commande_id: null, client: 'Test',
      date_reception: '2026-12-15', statut: 'signalee', remarque: '', photo_url: null,
      catalogue_image_url: null, created_by: null, created_at: '2026-12-15T10:00:00Z',
      sous_traitants: { id: 's1', nom: 'Sous-traitant A (démo)', telephone: '', remarque: '' },
      reclamation_lignes: [
        { id: 'l1', reclamation_id: 'r1', article: 'Patte', couleur: 'Burgundy', taille: null, quantite_manquante: 9, quantite_livree: 0, motif: 'manquant', statut_ligne: 'en_attente' },
        { id: 'l2', reclamation_id: 'r1', article: 'Patte', couleur: 'Marron', taille: null, quantite_manquante: 8, quantite_livree: 0, motif: 'manquant', statut_ligne: 'en_attente' },
      ],
    }];
    const st = computeReclamationStats(recs);
    expect(st.ouvertes).toBe(1);
    expect(st.topManquants[0].label).toBe('Patte · Burgundy');
    expect(st.topManquants[0].pieces).toBe(9);
  });
});

describe('Règle globale « Rôles, pas de noms personnels en dur »', () => {
  function walk(dir: string): string[] {
    const out: string[] = [];
    for (const entry of readdirSync(dir)) {
      const full = join(dir, entry);
      if (statSync(full).isDirectory()) out.push(...walk(full));
      else out.push(full);
    }
    return out;
  }

  it('ne contient aucun prénom démo en dur dans src/, README.md, TEST_PLAN.md et supabase/seed*.sql', () => {
    const root = process.cwd();
    const files = [
      ...walk(join(root, 'src')).filter((f) => !f.endsWith('reclamations.test.ts')),
      join(root, 'README.md'),
      join(root, 'TEST_PLAN.md'),
      ...readdirSync(join(root, 'supabase'))
        .filter((f) => f.startsWith('seed') && f.endsWith('.sql'))
        .map((f) => join(root, 'supabase', f)),
    ];
    const forbidden = /\b(Mourad|Maryem|Chifa|Karim|Hedi|Sonia|Nadia)\b/i;
    const hits: string[] = [];
    for (const f of files) {
      const content = readFileSync(f, 'utf8');
      if (forbidden.test(content)) hits.push(f);
    }
    expect(hits).toEqual([]);
  });
});
