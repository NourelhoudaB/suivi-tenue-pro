import { describe, expect, it } from 'vitest';
import {
  cleanPhoneDigits,
  clientPhoneSearchTokens,
  findClientsByPhone,
  formatPhone,
  getActiveClientPhone,
  isValidPhone8,
} from './phone';

describe('phone utilities', () => {
  it('nettoie et valide les numéros tunisiens à 8 chiffres', () => {
    expect(cleanPhoneDigits('23 028-321')).toBe('23028321');
    expect(isValidPhone8('23 028 321')).toBe(true);
    expect(isValidPhone8('2302832')).toBe(false);
    expect(isValidPhone8('230283219')).toBe(false);
    expect(formatPhone('23028321')).toBe('23 028 321');
  });

  it('bascule automatiquement sur le téléphone de secours si le principal est hors service', () => {
    const res = getActiveClientPhone({
      telephone: '23028321',
      telephone_secours: '52903947',
      telephone_hors_service: true,
      telephone_secours_hors_service: false,
    });
    expect(res.numero).toBe('52903947');
    expect(res.estSecours).toBe(true);
    expect(res.principalHorsService).toBe(true);
    expect(res.tousHorsService).toBe(false);
    expect(res.resume).toContain('Secours');
  });

  it('détecte les doublons sur le téléphone principal ET le téléphone de secours', () => {
    const clients = [
      { id: 'c1', nom: 'AIVO', telephone: '23028321', telephone_secours: '52903947' },
      { id: 'c2', nom: 'BIODEX', telephone: '92792541', telephone_secours: '95232172' },
    ];
    expect(findClientsByPhone(clients, '23 028 321').map((c) => c.nom)).toEqual(['AIVO']);
    expect(findClientsByPhone(clients, '52 903 947').map((c) => c.nom)).toEqual(['AIVO']);
    expect(findClientsByPhone(clients, '95232172', 'c2')).toEqual([]);
    expect(findClientsByPhone(clients, '5290')).toEqual([]);
  });

  it('retourne les tokens de recherche des deux numéros', () => {
    const tokens = clientPhoneSearchTokens({ telephone: '23 028 321', telephone_secours: '52 903 947' });
    expect(tokens).toContain('23028321');
    expect(tokens).toContain('52903947');
  });
});
