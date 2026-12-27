import { describe, expect, it } from 'vitest';
import { ROLE_LABELS } from './constants';
import {
  computeFormationPercent,
  FORMATION_GUIDES_BY_ROLE,
  FORMATION_MODULE_KEYS,
} from './formationData';
import type { AppRole } from './types';

describe('formationData (Centre de Formation Tenue Pro)', () => {
  it('provides a complete bilingual FR + Tounsi guide for every AppRole', () => {
    const allRoles = Object.keys(ROLE_LABELS) as AppRole[];
    for (const role of allRoles) {
      const g = FORMATION_GUIDES_BY_ROLE[role];
      expect(g, `Missing formation guide for role ${role}`).toBeDefined();
      expect(g.tagline.fr.length).toBeGreaterThan(10);
      expect(g.tagline.tn.length).toBeGreaterThan(10);
      expect(g.scriptAudio.fr.length).toBeGreaterThan(20);
      expect(g.scriptAudio.tn.length).toBeGreaterThan(20);
      expect(g.checklist.matin.length).toBeGreaterThan(0);
      expect(g.checklist.journee.length).toBeGreaterThan(0);
      expect(g.checklist.soir.length).toBeGreaterThan(0);
      expect(g.boutons.length).toBeGreaterThan(0);
      expect(g.erreurs.length).toBeGreaterThan(0);
      expect(g.tutorielEtapes.length).toBeGreaterThanOrEqual(3);
      expect(g.quiz.length).toBeGreaterThanOrEqual(3);
      for (const q of g.quiz) {
        expect(q.correctIndex).toBeGreaterThanOrEqual(0);
        expect(q.correctIndex).toBeLessThan(q.options.length);
      }
    }
  });

  it('computes formation completion percentage accurately', () => {
    expect(computeFormationPercent([], false)).toBe(0);
    expect(computeFormationPercent(['fiche', 'checklist', 'boutons'], false)).toBe(30);
    expect(computeFormationPercent([...FORMATION_MODULE_KEYS], false)).toBe(60);
    expect(computeFormationPercent([...FORMATION_MODULE_KEYS], true)).toBe(100);
  });
});
