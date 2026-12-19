import { describe, expect, it } from 'vitest';
import {
  displayUrl,
  displayUrls,
  restartWarning,
  serverFacts,
  streamFacts,
  yesNo,
} from '@/features/settings/server-facts';

describe('adresse présentable du serveur', () => {
  it('garde le protocole, l’hôte et le port', () => {
    expect(displayUrl('http://127.0.0.1:4599')).toBe('http://127.0.0.1:4599');
    expect(displayUrl('https://exemple.test')).toBe('https://exemple.test');
  });

  it('retire le slash final et garde un chemin utile', () => {
    expect(displayUrl('http://127.0.0.1:4599/')).toBe('http://127.0.0.1:4599');
    expect(displayUrl('http://127.0.0.1:4599/opencode/')).toBe('http://127.0.0.1:4599/opencode');
  });

  it('ne laisse jamais passer le mot de passe d’une URL', () => {
    const shown = displayUrl('http://opencode:tres-secret@127.0.0.1:4599/');
    expect(shown).toBe('http://127.0.0.1:4599');
    expect(shown).not.toContain('tres-secret');
    expect(shown).not.toContain('opencode');
  });

  it('retire aussi un mot de passe seul, sans nom d’utilisateur', () => {
    expect(displayUrl('http://:tres-secret@localhost:4599')).toBe('http://localhost:4599');
  });

  it('retire les paramètres et le fragment, où peut se cacher un jeton', () => {
    const shown = displayUrl('http://127.0.0.1:4599/api?token=tres-secret#cle=tres-secret');
    expect(shown).toBe('http://127.0.0.1:4599/api');
    expect(shown).not.toContain('tres-secret');
  });

  it('sait lire une adresse IPv6', () => {
    expect(displayUrl('http://[::1]:4599/')).toBe('http://[::1]:4599');
  });

  it('ignore les espaces autour de l’adresse', () => {
    expect(displayUrl('  http://127.0.0.1:4599  ')).toBe('http://127.0.0.1:4599');
  });

  it('refuse ce qui n’est pas une adresse web', () => {
    expect(displayUrl('127.0.0.1:4599')).toBeNull();
    expect(displayUrl('pas une adresse')).toBeNull();
    expect(displayUrl('')).toBeNull();
    expect(displayUrl('   ')).toBeNull();
    expect(displayUrl('file:///C:/secrets.txt')).toBeNull();
    expect(displayUrl('javascript:alert(1)')).toBeNull();
  });

  it('refuse ce qui n’est pas du texte', () => {
    expect(displayUrl(undefined)).toBeNull();
    expect(displayUrl(null)).toBeNull();
    expect(displayUrl(4599)).toBeNull();
    expect(displayUrl({ url: 'http://127.0.0.1' })).toBeNull();
  });
});

describe('liste des adresses', () => {
  it('garde l’ordre du serveur et retire les doublons', () => {
    expect(displayUrls(['http://127.0.0.1:4599', 'http://192.168.1.20:4599/', 'http://127.0.0.1:4599/'])).toEqual([
      'http://127.0.0.1:4599',
      'http://192.168.1.20:4599',
    ]);
  });

  it('écarte les entrées illisibles sans perdre les autres', () => {
    expect(displayUrls(['n’importe quoi', 42, null, 'http://127.0.0.1:4599'])).toEqual(['http://127.0.0.1:4599']);
  });

  it('est vide quand le serveur ne donne pas de liste', () => {
    expect(displayUrls(undefined)).toEqual([]);
    expect(displayUrls('http://127.0.0.1:4599')).toEqual([]);
    expect(displayUrls([])).toEqual([]);
  });
});

describe('état du direct', () => {
  it('rassure quand le flux est ouvert', () => {
    const facts = streamFacts('open');
    expect(facts.tone).toBe('ok');
    expect(facts.title).toBe('En direct');
  });

  it('prévient pendant une reconnexion, et le scanner bouge', () => {
    const facts = streamFacts('connecting');
    expect(facts.tone).toBe('warn');
    expect(facts.mood).toBe('waiting');
    expect(facts.scanner.mode).toBe('scan');
  });

  it('signale l’erreur quand le flux est fermé', () => {
    const facts = streamFacts('closed');
    expect(facts.tone).toBe('err');
    expect(facts.mood).toBe('error');
  });

  it('accorde la couleur du scanner à celle de l’état', () => {
    for (const status of ['open', 'connecting', 'closed'] as const) {
      const facts = streamFacts(status);
      expect(facts.scanner.tone).toBe(facts.tone);
    }
  });
});

describe('mise en garde avant redémarrage', () => {
  it('parle d’une conversation au singulier, accords compris', () => {
    const text = restartWarning(1);
    expect(text).toContain('dans une conversation');
    expect(text).toContain('sa réponse sera interrompue et devra être relancée');
  });

  it('compte les conversations au pluriel, accords compris', () => {
    const text = restartWarning(3);
    expect(text).toContain('dans 3 conversations');
    expect(text).toContain('ses réponses seront interrompues et devront être relancées');
  });
});

describe('faits sur le serveur', () => {
  const info = {
    version: '2.4.2',
    pid: 7424,
    hostname: 'atelier',
    urls: ['http://127.0.0.1:4599'],
    paths: { tmp: 'C:\\Users\\moi\\AppData\\Local\\Temp\\opencode' },
    capabilities: { persistentPty: true },
  };

  it('liste ce que le serveur dit de lui, dans un ordre fixe', () => {
    expect(serverFacts(info, 'C:\\outils\\opencode-cli.exe')).toEqual([
      { id: 'version', term: 'Version d’OpenCode', values: ['2.4.2'] },
      { id: 'pid', term: 'Processus (PID)', values: ['7424'] },
      { id: 'hostname', term: 'Machine', values: ['atelier'] },
      { id: 'urls', term: 'Adresse d’écoute', values: ['http://127.0.0.1:4599'] },
      { id: 'cli', term: 'Exécutable', values: ['C:\\outils\\opencode-cli.exe'] },
      { id: 'tmp', term: 'Dossier temporaire', values: ['C:\\Users\\moi\\AppData\\Local\\Temp\\opencode'] },
      { id: 'pty', term: 'Terminaux persistants', values: ['Oui'] },
    ]);
  });

  it('écrit le numéro de processus sans séparateur de milliers', () => {
    const facts = serverFacts({ pid: 1234567 }, undefined);
    expect(facts).toEqual([{ id: 'pid', term: 'Processus (PID)', values: ['1234567'] }]);
  });

  it('accorde le libellé quand le serveur écoute sur plusieurs adresses', () => {
    const facts = serverFacts({ urls: ['http://127.0.0.1:4599', 'http://192.168.1.20:4599'] }, undefined);
    expect(facts).toEqual([
      { id: 'urls', term: 'Adresses d’écoute', values: ['http://127.0.0.1:4599', 'http://192.168.1.20:4599'] },
    ]);
  });

  it('omet ce qui manque ou n’a pas la forme attendue', () => {
    const facts = serverFacts(
      { version: '  ', pid: '7424', hostname: null, urls: 'http://127.0.0.1', paths: 'tmp', capabilities: { persistentPty: 'oui' } },
      '',
    );
    expect(facts).toEqual([]);
  });

  it('refuse un numéro de processus invraisemblable', () => {
    expect(serverFacts({ pid: 0 }, undefined)).toEqual([]);
    expect(serverFacts({ pid: -4 }, undefined)).toEqual([]);
    expect(serverFacts({ pid: 12.5 }, undefined)).toEqual([]);
    expect(serverFacts({ pid: Number.NaN }, undefined)).toEqual([]);
  });

  it('dit non quand le serveur ne garde pas les terminaux', () => {
    expect(serverFacts({ capabilities: { persistentPty: false } }, undefined)).toEqual([
      { id: 'pty', term: 'Terminaux persistants', values: ['Non'] },
    ]);
  });

  it('ne laisse passer aucun secret, même si la réponse en contient', () => {
    const facts = serverFacts(
      { ...info, password: 'tres-secret', urls: ['http://opencode:tres-secret@127.0.0.1:4599/?token=tres-secret'] },
      undefined,
    );
    expect(JSON.stringify(facts)).not.toContain('tres-secret');
    expect(facts.find((fact) => fact.id === 'urls')?.values).toEqual(['http://127.0.0.1:4599']);
  });

  it('rend une liste vide quand le serveur n’a rien répondu d’exploitable', () => {
    expect(serverFacts(undefined, undefined)).toEqual([]);
    expect(serverFacts('2.4.2', undefined)).toEqual([]);
    expect(serverFacts(null, null)).toEqual([]);
  });
});

describe('fait facultatif', () => {
  it('dit oui ou non', () => {
    expect(yesNo(true)).toBe('Oui');
    expect(yesNo(false)).toBe('Non');
  });

  it('ne dit rien quand le serveur ne communique pas l’information', () => {
    expect(yesNo(null)).toBeNull();
    expect(yesNo(undefined)).toBeNull();
  });
});
