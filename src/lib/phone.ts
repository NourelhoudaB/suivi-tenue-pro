/**
 * Utilitaires pour les téléphones clients (Tunisie : 8 chiffres, principal + secours + hors service).
 */

export interface ClientPhoneInfo {
  id?: string;
  nom?: string;
  telephone?: string | null;
  telephone_secours?: string | null;
  telephone_hors_service?: boolean | null;
  telephone_secours_hors_service?: boolean | null;
  contact_partage_note?: string | null;
}

/** Garde uniquement les chiffres (0-9). */
export function cleanPhoneDigits(value: string | null | undefined): string {
  return (value ?? '').replace(/[^0-9]/g, '');
}

/** Vérifie qu'un numéro tunisien contient exactement 8 chiffres. */
export function isValidPhone8(value: string | null | undefined): boolean {
  return cleanPhoneDigits(value).length === 8;
}

/** Formate un numéro 8 chiffres en "XX XXX XXX" (sinon retourne la valeur brute nettoyée). */
export function formatPhone(value: string | null | undefined): string {
  const raw = (value ?? '').trim();
  if (!raw) return '';
  const digits = cleanPhoneDigits(raw);
  if (digits.length === 8) {
    return `${digits.slice(0, 2)} ${digits.slice(2, 5)} ${digits.slice(5, 8)}`;
  }
  return raw;
}

/**
 * Retourne le numéro actif à appeler en priorité pour un client :
 * - Si le principal est marqué hors service et un secours actif existe, retourne le secours.
 * - Sinon retourne le principal (ou le secours si principal vide).
 */
export function getActiveClientPhone(client: ClientPhoneInfo | null | undefined): {
  numero: string;
  estSecours: boolean;
  principalHorsService: boolean;
  secoursHorsService: boolean;
  tousHorsService: boolean;
  resume: string;
} {
  const p = (client?.telephone ?? '').trim();
  const s = (client?.telephone_secours ?? '').trim();
  const pHs = Boolean(client?.telephone_hors_service);
  const sHs = Boolean(client?.telephone_secours_hors_service);

  if (p && !pHs) {
    return {
      numero: p,
      estSecours: false,
      principalHorsService: false,
      secoursHorsService: sHs,
      tousHorsService: false,
      resume: s ? `${formatPhone(p)} (secours : ${formatPhone(s)}${sHs ? ' — HS' : ''})` : formatPhone(p),
    };
  }

  if (s && !sHs) {
    return {
      numero: s,
      estSecours: true,
      principalHorsService: pHs,
      secoursHorsService: false,
      tousHorsService: false,
      resume: pHs && p
        ? `${formatPhone(s)} (Secours — principal ${formatPhone(p)} HS)`
        : `${formatPhone(s)} (Secours)`,
    };
  }

  const fallback = p || s;
  return {
    numero: fallback,
    estSecours: !p && Boolean(s),
    principalHorsService: pHs,
    secoursHorsService: sHs,
    tousHorsService: Boolean(fallback) && ((Boolean(p) ? pHs : true) && (Boolean(s) ? sHs : true)),
    resume: fallback ? `${formatPhone(fallback)} (Hors service)` : '',
  };
}

/**
 * Recherche tous les clients dont le téléphone principal OU le téléphone de secours
 * correspond au numéro saisi (comparaison sur les 8 chiffres).
 */
export function findClientsByPhone<T extends ClientPhoneInfo>(
  clients: T[],
  phoneInput: string,
  excludeClientId?: string | null,
): T[] {
  const digits = cleanPhoneDigits(phoneInput);
  if (digits.length < 8) return [];
  return clients.filter((c) => {
    if (excludeClientId && c.id === excludeClientId) return false;
    const pDigits = cleanPhoneDigits(c.telephone);
    const sDigits = cleanPhoneDigits(c.telephone_secours);
    return (pDigits.length >= 8 && pDigits === digits) || (sDigits.length >= 8 && sDigits === digits);
  });
}

/** Retourne toutes les chaînes téléphoniques d'un client pour les moteurs de recherche. */
export function clientPhoneSearchTokens(client: ClientPhoneInfo | null | undefined): string[] {
  if (!client) return [];
  const out: string[] = [];
  if (client.telephone) {
    out.push(client.telephone, cleanPhoneDigits(client.telephone));
  }
  if (client.telephone_secours) {
    out.push(client.telephone_secours, cleanPhoneDigits(client.telephone_secours));
  }
  return out.filter(Boolean);
}
