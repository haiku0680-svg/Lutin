import { describe, expect, it } from 'vitest';
import { microphoneErrorMessage } from '@/features/voice/microphone';

describe('messages d’erreur du micro', () => {
  it('explique un refus et où le lever dans Windows', () => {
    expect(microphoneErrorMessage(new DOMException('', 'NotAllowedError'))).toMatch(/refusé.*Confidentialité/);
  });

  it('distingue l’absence de micro et un micro occupé', () => {
    expect(microphoneErrorMessage(new DOMException('', 'NotFoundError'))).toMatch(/Aucun micro/);
    expect(microphoneErrorMessage(new DOMException('', 'NotReadableError'))).toMatch(/autre application/);
  });

  it('garde le détail d’une erreur inattendue', () => {
    expect(microphoneErrorMessage(new Error('panne'))).toBe('Le micro n’a pas pu démarrer : panne');
    expect(microphoneErrorMessage('?')).toBe('Le micro n’a pas pu démarrer.');
  });
});
