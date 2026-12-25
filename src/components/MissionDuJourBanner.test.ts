import { describe, expect, it } from 'vitest';
import {
  buildMissionBonCommandeData,
  filterMissionsForRole,
  findMissionCommande,
  resolveMissionArticleImages,
  type MissionCommandeDetail,
} from './MissionDuJourBanner';
import { filterImagesForOrderedArticles } from '../lib/bonCommandePdf';
import type { CatalogueProduit, MissionJour, TaskImage } from '../lib/types';

const sampleCmd: MissionCommandeDetail = {
  id: 'cmd-1',
  reference: 'CMD-2026-101',
  date_commande: '2026-12-20',
  date_livraison: '2026-12-24',
  notes: 'Polo Piqué · Broderie poitrine',
  commercial_nom: 'Sami',
  clients: { nom: 'Clinique El Manar', telephone: '22112233' },
  commande_lignes: [
    { id: 'l-1', taille: 'L', couleur: 'Bleu Marine', quantite: 20, type_ligne: 'personnalise', modeles: { nom: 'Polo Piqué' } },
    { id: 'l-2', taille: 'M', couleur: 'Blanc', quantite: 15, type_ligne: 'standard', modeles: { nom: 'Blouse Médicale' } },
  ],
};

const sampleCatalogue: CatalogueProduit[] = [
  {
    id: 'cat-1',
    titre: 'Polo Piqué',
    handle: 'polo-pique',
    image_url: 'https://tenuepro.tn/img/polo-default.jpg',
    url: 'https://tenuepro.tn/products/polo-pique',
    prix: '45',
    collection: 'Polos',
    synced_at: '2026-12-01',
    couleurs_images: {
      'Bleu Marine': 'https://tenuepro.tn/img/polo-bleu.jpg',
    },
  },
  {
    id: 'cat-2',
    titre: 'Blouse Médicale',
    handle: 'blouse-medicale',
    image_url: 'https://tenuepro.tn/img/blouse-blanc.jpg',
    url: 'https://tenuepro.tn/products/blouse-medicale',
    prix: '60',
    collection: 'Médical',
    synced_at: '2026-12-01',
  },
];

describe('MissionDuJourBanner helpers', () => {
  it('finds a commande by commande_id first, then falls back to normalized reference', () => {
    const byId = { 'cmd-1': sampleCmd };
    const byRef = { 'cmd-2026-101': sampleCmd };

    expect(findMissionCommande({ commande_id: 'cmd-1', commande_ref: '' }, byId, byRef)).toBe(sampleCmd);
    expect(findMissionCommande({ commande_id: null, commande_ref: '  CMD-2026-101  ' }, byId, byRef)).toBe(sampleCmd);
    expect(findMissionCommande({ commande_id: null, commande_ref: 'UNKNOWN' }, byId, byRef)).toBeNull();
  });

  it('resolves article images from task_images and falls back to color-matched catalogue images without duplicates', () => {
    const uploaded: TaskImage[] = [
      {
        id: 'img-1',
        tache_id: null,
        modele_id: null,
        commande_id: 'cmd-1',
        source: 'upload',
        url: 'https://storage.example/polo-custom.jpg',
        titre: 'Polo Piqué',
        produit_url: null,
      },
      {
        id: 'img-dup',
        tache_id: null,
        modele_id: null,
        commande_id: 'cmd-1',
        source: 'upload',
        url: 'https://storage.example/polo-custom.jpg',
        titre: 'Polo Piqué',
        produit_url: null,
      },
    ];

    const withUpload = resolveMissionArticleImages(sampleCmd, uploaded, sampleCatalogue);
    expect(withUpload).toHaveLength(2);
    expect(withUpload[0].url).toBe('https://storage.example/polo-custom.jpg');
    expect(withUpload[1].url).toBe('https://tenuepro.tn/img/blouse-blanc.jpg');

    const catalogueOnly = resolveMissionArticleImages(sampleCmd, [], sampleCatalogue);
    expect(catalogueOnly).toHaveLength(2);
    expect(catalogueOnly[0].url).toBe('https://tenuepro.tn/img/polo-bleu.jpg');
    expect(catalogueOnly[0].titre).toBe('Polo Piqué · Bleu Marine');
    expect(catalogueOnly[1].url).toBe('https://tenuepro.tn/img/blouse-blanc.jpg');
  });

  it('builds Bon de commande data with all ordered articles, quantities, and article images', () => {
    const imgs = resolveMissionArticleImages(sampleCmd, [], sampleCatalogue);
    const data = buildMissionBonCommandeData(
      { commande_ref: 'CMD-2026-101', client_nom: 'Clinique El Manar', objectif: 'Livrer 16h' },
      sampleCmd,
      imgs,
    );
    expect(data.reference).toBe('CMD-2026-101');
    expect(data.client).toBe('Clinique El Manar');
    expect(data.telephone).toBe('22112233');
    expect(data.commercial).toBe('Sami');
    expect(data.rows).toEqual([
      { article: 'Polo Piqué', taille: 'L', couleur: 'Bleu Marine', quantite: 20, type_ligne: 'personnalise' },
      { article: 'Blouse Médicale', taille: 'M', couleur: 'Blanc', quantite: 15, type_ligne: 'standard' },
    ]);
    expect(data.images).toEqual([
      { url: 'https://tenuepro.tn/img/polo-bleu.jpg', titre: 'Polo Piqué · Bleu Marine', source: 'catalogue' },
      { url: 'https://tenuepro.tn/img/blouse-blanc.jpg', titre: 'Blouse Médicale · Blanc', source: 'catalogue' },
    ]);
  });

  it('excludes unrelated catalogue images from removed or other articles while keeping uploaded photos', () => {
    const imgs = [
      { url: 'https://cdn.shopify.com/gilet.webp', titre: 'Gilet industriel — Gris', source: 'catalogue' },
      { url: 'https://storage.example/noir-devant.jpg', titre: 'Noir-devant', source: 'upload' },
      { url: 'https://cdn.shopify.com/blouse.webp', titre: 'Blouse Médicale — Noir', source: 'catalogue' },
    ];
    const filtered = filterImagesForOrderedArticles(imgs, ['BLOUSE NOIR col chemise']);
    expect(filtered.map((i) => i.titre)).toEqual(['Noir-devant', 'Blouse Médicale — Noir']);
  });

  it('filters missions for R&D and Chaîne Express accounts using inclure_rd_express', () => {
    const base: MissionJour = {
      id: 'm-1',
      date: '2026-12-24',
      commande_id: null,
      commande_ref: 'CMD-1',
      client_nom: 'Client A',
      priorite_rang: 1,
      objectif: 'Test',
      statut: 'en_cours',
      inclure_rd_express: false,
      created_by: null,
      created_by_nom: 'Ordo',
      created_at: '2026-12-24T08:00:00Z',
      updated_at: '2026-12-24T08:00:00Z',
    };
    const list: MissionJour[] = [
      base,
      { ...base, id: 'm-2', commande_ref: 'CMD-2', inclure_rd_express: true },
    ];

    expect(filterMissionsForRole(list, 'coupe').map((m) => m.id)).toEqual(['m-1', 'm-2']);
    expect(filterMissionsForRole(list, 'ordo').map((m) => m.id)).toEqual(['m-1', 'm-2']);
    expect(filterMissionsForRole(list, 'responsable_rd_express').map((m) => m.id)).toEqual(['m-2']);
    expect(filterMissionsForRole(list, 'rd').map((m) => m.id)).toEqual(['m-2']);
  });
});
