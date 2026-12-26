import { describe, expect, it } from 'vitest';
import { computePresseLoads } from '../components/PresseLoadPicker';
import { roleToDefaultService } from '../pages/DemandesAchat';
import { getEffectiveMontant } from '../pages/Finance';
import { computeFinitionSummary } from '../pages/Finition';
import type { FinitionSuivi } from './types';

describe('Phase 3 & Finance helpers', () => {
  it('identifie correctement la presse la plus libre selon tâches et pièces', () => {
    const loads = computePresseLoads([
      { role_cible: 'presse_1', statut: 'en_cours', tache_details: { quantite_prevue: 40 } },
      { role_cible: 'presse_2', statut: 'a_faire', tache_details: { quantite_prevue: 10 } },
      { role_cible: 'presse_3', statut: 'termine', tache_details: { quantite_prevue: 999 } },
    ]);
    const p1 = loads.find((l) => l.role === 'presse_1')!;
    const p2 = loads.find((l) => l.role === 'presse_2')!;
    const p3 = loads.find((l) => l.role === 'presse_3')!;

    expect(p1).toMatchObject({ nbTaches: 1, totalPieces: 40, isLeastLoaded: false });
    expect(p2).toMatchObject({ nbTaches: 1, totalPieces: 10, isLeastLoaded: false });
    expect(p3).toMatchObject({ nbTaches: 0, totalPieces: 0, isLeastLoaded: true });
  });

  it('mappe chaque rôle atelier vers son service achat par défaut', () => {
    expect(roleToDefaultService('traceur')).toBe('traceur');
    expect(roleToDefaultService('matelassage')).toBe('matelassage');
    expect(roleToDefaultService('coupe')).toBe('coupe');
    expect(roleToDefaultService('responsable_broderie')).toBe('broderie');
    expect(roleToDefaultService('presse_1')).toBe('dtf_presses');
    expect(roleToDefaultService('presse_2')).toBe('dtf_presses');
    expect(roleToDefaultService('presse_3')).toBe('dtf_presses');
    expect(roleToDefaultService('etiquetage')).toBe('etiquetage');
    expect(roleToDefaultService('chef_chaine_1')).toBe('chaine');
    expect(roleToDefaultService('finition')).toBe('finition');
  });

  it('calcule le montant financier effectif avec priorité réel > estimé > PU×Qté', () => {
    expect(getEffectiveMontant({ montant_reel: 120.5, montant_estime: 100, prix_unitaire: 10, quantite: 10 })).toBe(120.5);
    expect(getEffectiveMontant({ montant_reel: null, montant_estime: 85, prix_unitaire: 10, quantite: 10 })).toBe(85);
    expect(getEffectiveMontant({ montant_reel: null, montant_estime: null, prix_unitaire: 12.5, quantite: 4 })).toBe(50);
    expect(getEffectiveMontant({ montant_reel: null, montant_estime: null, prix_unitaire: null, quantite: 4 })).toBe(0);
  });

  it('agrège correctement les quantités partielles de Finition', () => {
    const rows: FinitionSuivi[] = [
      {
        id: 'f1',
        commande_id: 'c1',
        commande_ligne_id: null,
        source_type: 'chaine',
        article: 'Veste Chef',
        couleur: 'Noir',
        taille: 'L',
        qte_commandee: 50,
        qte_controlee: 40,
        qte_emballee: 35,
        qte_a_retoucher: 2,
        qte_pret_non_stocke: 20,
        qte_fini_stocke: 10,
        qte_livree: 5,
        note: '',
        updated_by: null,
        created_at: '',
        updated_at: '',
      },
    ];
    expect(computeFinitionSummary(rows)).toEqual({
      totalCmd: 50,
      controle: 40,
      emballe: 35,
      retouche: 2,
      pretNonStocke: 20,
      finiStocke: 10,
      livre: 5,
    });
  });
});
