/** Tests du décodage des trames d'un terminal et du suivi du curseur de reprise. */
import { describe, expect, it } from 'vitest';
import type { PtyInfo } from '@/api/types';
import { advanceCursor, decodeFrame, ptyFate } from '@/features/terminal/pty-protocol';

/** Trame de contrôle telle que le serveur l'émet : l'octet 0x00 suivi d'un JSON en UTF-8. */
function control(json: string, marker = 0x00): ArrayBuffer {
  const body = new TextEncoder().encode(json);
  const bytes = new Uint8Array(body.length + 1);
  bytes[0] = marker;
  bytes.set(body, 1);
  return bytes.buffer;
}

function pty(overrides: Partial<PtyInfo>): PtyInfo {
  return {
    id: 'pty_1',
    title: 'powershell',
    command: 'powershell.exe',
    args: [],
    cwd: 'C:\\projets\\fournil',
    status: 'running',
    pid: 4242,
    ...overrides,
  };
}

describe('decodeFrame', () => {
  it('rend une trame texte telle quelle, séquences de contrôle comprises', () => {
    const text = '\u001b[32mPS C:\\projets>\u001b[0m dir\r\n';

    expect(decodeFrame(text)).toEqual({ kind: 'output', text });
  });

  it('accepte une trame texte vide', () => {
    expect(decodeFrame('')).toEqual({ kind: 'output', text: '' });
  });

  it('lit le curseur d’une trame de contrôle', () => {
    expect(decodeFrame(control('{"cursor":1113}'))).toEqual({ kind: 'cursor', cursor: 1113 });
    expect(decodeFrame(control('{"cursor":0}'))).toEqual({ kind: 'cursor', cursor: 0 });
  });

  it('lit une trame de contrôle reçue sous forme de vue sur un tampon plus grand', () => {
    const whole = new Uint8Array([0xff, 0xff, ...new Uint8Array(control('{"cursor":7}')), 0xff]);
    const view = whole.subarray(2, whole.length - 1);

    expect(decodeFrame(view)).toEqual({ kind: 'cursor', cursor: 7 });
  });

  it('ignore une trame binaire qui ne commence pas par l’octet de contrôle', () => {
    expect(decodeFrame(control('{"cursor":12}', 0x01))).toEqual({ kind: 'ignored' });
    expect(decodeFrame(new ArrayBuffer(0))).toEqual({ kind: 'ignored' });
  });

  it.each<[string, string]>([
    ['un JSON tronqué', '{"cursor":'],
    ['un JSON qui n’est pas un objet', '42'],
    ['la valeur null', 'null'],
    ['un curseur absent', '{"autre":1}'],
    ['un curseur négatif', '{"cursor":-1}'],
    ['un curseur décimal', '{"cursor":1.5}'],
    ['un curseur en texte', '{"cursor":"12"}'],
    ['un curseur hors des entiers sûrs', '{"cursor":1e300}'],
  ])('ignore une trame de contrôle portant %s', (_label, json) => {
    expect(decodeFrame(control(json))).toEqual({ kind: 'ignored' });
  });

  it('ignore ce qui n’est ni du texte ni des octets', () => {
    for (const data of [null, undefined, 12, { cursor: 3 }, ['a']]) {
      expect(decodeFrame(data)).toEqual({ kind: 'ignored' });
    }
  });
});

describe('advanceCursor', () => {
  it('avance de la longueur du texte reçu', () => {
    expect(advanceCursor(10, { kind: 'output', text: 'bonjour' })).toBe(17);
    expect(advanceCursor(10, { kind: 'output', text: '' })).toBe(10);
  });

  it('compte en unités UTF-16, comme le serveur, et non en octets', () => {
    // « é » : 1 unité (2 octets) ; « € » : 1 unité (3 octets) ; l’émoji : 2 unités (4 octets).
    expect(advanceCursor(0, { kind: 'output', text: 'é€\u{1f600}' })).toBe(4);
  });

  it('s’aligne sur le curseur annoncé par le serveur, même s’il diffère du compte local', () => {
    expect(advanceCursor(5000, { kind: 'cursor', cursor: 10_000 })).toBe(10_000);
    expect(advanceCursor(5000, { kind: 'cursor', cursor: 4990 })).toBe(4990);
  });

  it('ne bouge pas sur une trame ignorée', () => {
    expect(advanceCursor(321, { kind: 'ignored' })).toBe(321);
  });

  it('retombe sur le curseur du serveur après un rejeu partiel suivi de sortie en direct', () => {
    const frames = [
      decodeFrame('fin de l’historique'),
      decodeFrame(control('{"cursor":1119}')),
      decodeFrame('suite\r\n'),
    ];

    expect(frames.reduce(advanceCursor, 556)).toBe(1119 + 7);
  });
});

describe('ptyFate', () => {
  it('reconnaît un terminal dont le processus tourne encore', () => {
    expect(ptyFate([pty({ id: 'pty_0' }), pty({ id: 'pty_1' })], 'pty_1')).toEqual({ state: 'running' });
  });

  it('rend le code de sortie d’un processus terminé', () => {
    expect(ptyFate([pty({ status: 'exited', exitCode: 3 })], 'pty_1')).toEqual({ state: 'exited', exitCode: 3 });
    expect(ptyFate([pty({ status: 'exited', exitCode: 0 })], 'pty_1')).toEqual({ state: 'exited', exitCode: 0 });
  });

  it('accepte un processus terminé sans code de sortie connu', () => {
    expect(ptyFate([pty({ status: 'exited' })], 'pty_1')).toEqual({ state: 'exited', exitCode: null });
  });

  it('signale un terminal absent de la liste', () => {
    expect(ptyFate([pty({ id: 'pty_autre' })], 'pty_1')).toEqual({ state: 'missing' });
    expect(ptyFate([], 'pty_1')).toEqual({ state: 'missing' });
  });
});
