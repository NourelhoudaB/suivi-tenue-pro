import { describe, expect, it } from 'vitest';
import {
  computeCommandeDetailedProgress,
  isCommandeEnAttenteOrdo,
  isTaskBlockedWithMotif,
} from './planJour';

describe('Règles KPI Production, Rupture & Blocage', () => {
  it('1. Commande en attente Ordo : exclue de En production même si tâche auto non attribuée', () => {
    expect(
      isCommandeEnAttenteOrdo({ statut: 'a_faire', chaine_production: null }, [], false),
    ).toBe(true);

    // Tâche Modéliste non attribuée et non démarrée -> reste En attente Ordo
    expect(
      isCommandeEnAttenteOrdo(
        { statut: 'a_faire', chaine_production: null },
        [{ role_cible: 'modeliste', statut: 'a_faire', assigne_a: null, started_at: null }],
        false,
      ),
    ).toBe(true);

    // La réception / démarrage par Impression DTF, Picage ou Broderie ne met PAS la commande en production
    expect(
      isCommandeEnAttenteOrdo(
        { statut: 'a_faire', chaine_production: null },
        [
          { role_cible: 'responsable_impression', statut: 'en_cours', assigne_a: 'u-dtf', started_at: '2026-12-22T09:00:00Z' },
          { role_cible: 'responsable_picage', statut: 'en_cours', assigne_a: 'u-pic', started_at: '2026-12-22T09:05:00Z' },
          { role_cible: 'responsable_broderie', statut: 'a_faire', assigne_a: 'u-brod', started_at: null },
        ],
        false,
      ),
    ).toBe(true);

    // Même si un trigger DB a passé cmd.statut='en_cours' après démarrage DTF, sans dispatch Ordo -> reste En attente Ordo (cas Ever Green)
    expect(
      isCommandeEnAttenteOrdo(
        { statut: 'en_cours', chaine_production: null },
        [
          { role_cible: 'modeliste', statut: 'a_faire', assigne_a: null, started_at: null },
          { role_cible: 'responsable_impression', statut: 'en_cours', assigne_a: 'u-dtf', started_at: '2026-12-22T09:00:00Z' },
        ],
        false,
      ),
    ).toBe(true);

    // Dès qu'une tâche est envoyée vers Matelassage / Traceur / Coupe / Étiquetage (même équipe / non démarrée) -> En production !
    expect(
      isCommandeEnAttenteOrdo(
        { statut: 'a_faire', chaine_production: null },
        [{ role_cible: 'matelassage', statut: 'a_faire', assigne_a: null, started_at: null }],
        false,
      ),
    ).toBe(false);

    expect(
      isCommandeEnAttenteOrdo(
        { statut: 'a_faire', chaine_production: null },
        [{ role_cible: 'traceur', statut: 'a_faire', assigne_a: null, started_at: null }],
        false,
      ),
    ).toBe(false);

    // Dès qu'Ordo attribue à un Modéliste spécifique -> En production !
    expect(
      isCommandeEnAttenteOrdo(
        { statut: 'a_faire', chaine_production: null },
        [{ role_cible: 'modeliste', statut: 'a_faire', assigne_a: 'user-mod-1', started_at: null }],
        false,
      ),
    ).toBe(false);

    expect(
      isCommandeEnAttenteOrdo({ statut: 'a_faire', chaine_production: 'chaine_1' }, [], false),
    ).toBe(false);
  });

  it('2. Rupture (totale ou partielle) ne bloque PAS la commande et expose réservé + rupture', () => {
    const res = computeCommandeDetailedProgress(
      [],
      [
        {
          id: 'l-res',
          taille: 'M',
          couleur: 'Bleu',
          quantite: 20,
          type_ligne: 'standard',
          statut_ligne: 'reserve',
          qte_reservee: 20,
          qte_manquante: 0,
          modeles: { nom: 'Polo Standard' },
        },
        {
          id: 'l-part',
          taille: 'L',
          couleur: 'Bleu',
          quantite: 15,
          type_ligne: 'standard',
          statut_ligne: 'en_rupture',
          qte_reservee: 6,
          qte_manquante: 9,
          modeles: { nom: 'Polo Standard' },
        },
        {
          id: 'l-rup',
          taille: 'XL',
          couleur: 'Noir',
          quantite: 10,
          type_ligne: 'standard',
          statut_ligne: 'en_rupture',
          qte_reservee: 0,
          qte_manquante: 10,
          modeles: { nom: 'Veste Standard' },
        },
      ],
      null,
    );

    expect(res.bloqueesCount).toBe(0);
    expect(res.rupturesCount).toBe(2);
    expect(res.lignes.every((l) => l.bloquee === false)).toBe(true);

    const part = res.lignes.find((l) => l.id === 'l-part')!;
    expect(part.enRupture).toBe(true);
    expect(part.qteReservee).toBe(6);
    expect(part.qteManquante).toBe(9);

    const rup = res.lignes.find((l) => l.id === 'l-rup')!;
    expect(rup.enRupture).toBe(true);
    expect(rup.qteReservee).toBe(0);
    expect(rup.qteManquante).toBe(10);
  });

  it('3. Le blocage dépend uniquement du motif de blocage (comptes_rendus.probleme)', () => {
    expect(isTaskBlockedWithMotif({ statut: 'bloque', comptes_rendus: [] })).toBe(false);
    expect(isTaskBlockedWithMotif({ statut: 'bloque', comptes_rendus: [{ probleme: '   ', commentaire: '' }] })).toBe(false);
    expect(isTaskBlockedWithMotif({ statut: 'bloque', comptes_rendus: [{ probleme: 'Tissu non reçu', commentaire: '' }] })).toBe(true);
    expect(isTaskBlockedWithMotif({ statut: 'en_cours', comptes_rendus: [{ probleme: 'Note', commentaire: '' }] })).toBe(false);

    const res = computeCommandeDetailedProgress(
      [
        {
          role_cible: 'coupe',
          statut: 'bloque',
          comptes_rendus: [{ probleme: 'Panne machine coupe', commentaire: '' }],
          modele: 'Blouse Perso',
          tache_details: null,
        },
      ],
      [
        {
          id: 'l-perso',
          taille: 'M',
          couleur: 'Blanc',
          quantite: 30,
          type_ligne: 'personnalise',
          statut_ligne: 'en_production',
          modeles: { nom: 'Blouse Perso' },
        },
      ],
      'chaine_1',
    );

    expect(res.bloqueesCount).toBe(1);
    expect(res.lignes[0].bloquee).toBe(true);
    expect(res.lignes[0].motifBlocage).toBe('Panne machine coupe');
  });

  it('4. Commande mixte : articles standards et personnalisés coexistent proprement', () => {
    const res = computeCommandeDetailedProgress(
      [
        {
          role_cible: 'traceur',
          statut: 'en_cours',
          comptes_rendus: [],
          modele: 'Blouse Sur-Mesure',
          tache_details: null,
        },
      ],
      [
        {
          id: 'l-std',
          taille: 'L',
          couleur: 'Marine',
          quantite: 12,
          type_ligne: 'standard',
          statut_ligne: 'reserve',
          qte_reservee: 12,
          qte_manquante: 0,
          modeles: { nom: 'Pantalon Standard' },
        },
        {
          id: 'l-perso',
          taille: 'L',
          couleur: 'Marine',
          quantite: 8,
          type_ligne: 'personnalise',
          statut_ligne: 'en_production',
          modeles: { nom: 'Blouse Sur-Mesure' },
        },
      ],
      null,
    );

    expect(res.typeCommande).toBe('mixte');
    expect(res.bloqueesCount).toBe(0);
    expect(res.rupturesCount).toBe(0);
    expect(res.lignes[0].typeLigne).toBe('standard');
    expect(res.lignes[0].pret).toBe(true);
    expect(res.lignes[1].typeLigne).toBe('personnalise');
    expect(res.lignes[1].etape).toContain('Traceur');
  });

  it('5. Ne cumule jamais Modéliste + Traceur (garde uniquement Traceur si déjà envoyé au Traceur)', () => {
    const res = computeCommandeDetailedProgress(
      [
        { role_cible: 'modeliste', statut: 'a_faire', comptes_rendus: [], modele: 'Blouse', tache_details: null },
        { role_cible: 'traceur', statut: 'a_faire', comptes_rendus: [], modele: 'Blouse', tache_details: null },
        { role_cible: 'responsable_impression', statut: 'a_faire', comptes_rendus: [], modele: 'Blouse', tache_details: null },
      ],
      [
        {
          id: 'l-1',
          taille: 'L',
          couleur: 'Noir',
          quantite: 10,
          type_ligne: 'personnalise',
          statut_ligne: 'en_production',
          modeles: { nom: 'Blouse' },
        },
      ],
      null,
    );

    expect(res.lignes[0].etape).toBe('Traceur + Responsable Impression');
    expect(res.lignes[0].etape).not.toContain('Modéliste');
    expect(res.enModelisationCount).toBe(0);
  });
});
