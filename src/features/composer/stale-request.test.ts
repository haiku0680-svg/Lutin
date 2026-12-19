/** Tests de `stale-request.ts` : reconnaître une demande que le serveur n'attend plus. */
import { describe, expect, it } from 'vitest';
import { ApiError } from '@/api/client';
import { isStaleRequest } from '@/features/composer/stale-request';

describe('isStaleRequest', () => {
  it('une demande introuvable, déjà traitée ou expirée est périmée', () => {
    expect(isStaleRequest(new ApiError('introuvable', 404))).toBe(true);
    expect(isStaleRequest(new ApiError('déjà répondue', 409))).toBe(true);
    expect(isStaleRequest(new ApiError('expirée', 410))).toBe(true);
  });

  it('un refus, une panne du serveur ou du réseau ne disent rien de la demande', () => {
    expect(isStaleRequest(new ApiError('mode démonstration', 403))).toBe(false);
    expect(isStaleRequest(new ApiError('erreur interne', 500))).toBe(false);
    expect(isStaleRequest(new ApiError('réseau', 0))).toBe(false);
  });

  it('une erreur qui ne vient pas de l’API n’est pas concluante', () => {
    expect(isStaleRequest(new Error('introuvable'))).toBe(false);
    expect(isStaleRequest('404')).toBe(false);
    expect(isStaleRequest(null)).toBe(false);
  });
});
