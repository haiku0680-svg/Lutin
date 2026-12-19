/** Tests des noms de terminaux : clés de chemin, shells proposés, titres par défaut et saisis. */
import { describe, expect, it } from 'vitest';
import {
  cleanTitle,
  defaultTitle,
  FALLBACK_LABEL,
  findShell,
  pathKey,
  shellChoices,
  shellLabel,
  TITLE_MAX_LENGTH,
} from '@/features/terminal/terminal-titles';

/** La liste que renvoie réellement le serveur sur une machine Windows. */
const SERVER_SHELLS = [
  { path: 'C:\\Program Files\\PowerShell\\7\\pwsh.exe', name: 'pwsh', acceptable: true },
  { path: 'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.EXE', name: 'powershell', acceptable: true },
  { path: 'C:\\Program Files\\Git\\bin\\bash.exe', name: 'bash', acceptable: true },
  { path: 'C:\\Windows\\system32\\cmd.exe', name: 'cmd', acceptable: true },
];

describe('pathKey', () => {
  it('donne la même clé à deux écritures du même dossier', () => {
    const key = pathKey('C:\\Projets\\Fournil');

    expect(pathKey('c:/projets/fournil/')).toBe(key);
    expect(pathKey('C:/Projets/Fournil')).toBe(key);
  });

  it('distingue deux dossiers différents', () => {
    expect(pathKey('C:\\projets\\fournil')).not.toBe(pathKey('C:\\projets\\fournil-2'));
  });
});

describe('shellChoices', () => {
  it('garde les shells utilisables, dans l’ordre du serveur', () => {
    expect(shellChoices(SERVER_SHELLS).map((choice) => choice.label)).toEqual(['pwsh', 'powershell', 'bash', 'cmd']);
  });

  it('écarte les shells que le serveur juge inutilisables', () => {
    const shells = [...SERVER_SHELLS, { path: '/usr/bin/nologin', name: 'nologin', acceptable: false }];

    expect(shellChoices(shells).map((choice) => choice.label)).not.toContain('nologin');
  });

  it('ne garde qu’une entrée par chemin, casse et séparateurs ignorés', () => {
    const shells = [
      { path: 'C:\\Windows\\system32\\cmd.exe', name: 'cmd', acceptable: true },
      { path: 'c:/windows/System32/cmd.exe', name: 'cmd', acceptable: true },
    ];

    expect(shellChoices(shells)).toEqual([{ path: 'C:\\Windows\\system32\\cmd.exe', label: 'cmd' }]);
  });

  it('ajoute le chemin abrégé quand deux shells portent le même nom', () => {
    const shells = [
      { path: 'C:\\Program Files\\Git\\bin\\bash.exe', name: 'bash', acceptable: true },
      { path: 'C:\\Windows\\System32\\bash.exe', name: 'bash', acceptable: true },
      { path: 'C:\\Windows\\system32\\cmd.exe', name: 'cmd', acceptable: true },
    ];

    const choices = shellChoices(shells);

    expect(choices[0]?.hint).toBe('C:/Program Files/Git/bin/bash.exe');
    expect(choices[1]?.hint).toBe('C:/Windows/System32/bash.exe');
    expect(choices[2]?.hint).toBeUndefined();
  });

  it('déduit le nom du chemin quand le serveur n’en donne pas', () => {
    expect(shellChoices([{ path: '/usr/bin/zsh', acceptable: true }])).toEqual([{ path: '/usr/bin/zsh', label: 'zsh' }]);
    expect(shellChoices([{ path: '/bin/fish', name: '  ', acceptable: true }])[0]?.label).toBe('fish');
  });

  it('ignore les entrées mal formées au lieu de lever', () => {
    const shells = [null, 'bash', 12, {}, { path: 42, acceptable: true }, { path: '  ', acceptable: true }, { path: '/bin/sh' }];

    expect(shellChoices(shells)).toEqual([]);
  });

  it('rend une liste vide pour une réponse qui n’est pas une liste', () => {
    for (const response of [null, undefined, 'bash', { data: [] }]) {
      expect(shellChoices(response)).toEqual([]);
    }
  });
});

describe('findShell', () => {
  const choices = shellChoices(SERVER_SHELLS);

  it('retrouve un shell malgré une casse ou des séparateurs différents', () => {
    // Le serveur liste « powershell.EXE » mais lance « powershell.exe ».
    expect(findShell(choices, 'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe')?.label).toBe('powershell');
    expect(findShell(choices, 'c:/program files/git/bin/bash.exe')?.label).toBe('bash');
  });

  it('ne trouve rien pour un shell inconnu ou absent', () => {
    expect(findShell(choices, 'C:\\outils\\nu.exe')).toBeUndefined();
    expect(findShell(choices, null)).toBeUndefined();
    expect(findShell(choices, '')).toBeUndefined();
  });
});

describe('shellLabel', () => {
  it('préfère le nom que le serveur donne au shell', () => {
    const choices = shellChoices([{ path: 'C:\\outils\\nu\\bin\\nu.exe', name: 'Nushell', acceptable: true }]);

    expect(shellLabel('C:\\outils\\nu\\bin\\nu.exe', choices)).toBe('Nushell');
  });

  it.each<[string, string]>([
    ['C:\\Program Files\\Git\\bin\\bash.exe', 'bash'],
    ['C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.EXE', 'powershell'],
    ['C:\\Windows\\system32\\cmd.exe', 'cmd'],
    ['/usr/bin/zsh', 'zsh'],
    ['fish', 'fish'],
    ['C:\\outils\\Lanceur.CMD', 'lanceur'],
  ])('déduit le nom d’un shell inconnu de sa commande : %s → %s', (command, expected) => {
    expect(shellLabel(command)).toBe(expected);
  });

  it('retombe sur le titre d’attente pour une commande vide', () => {
    expect(shellLabel('')).toBe(FALLBACK_LABEL);
    expect(shellLabel('   ')).toBe(FALLBACK_LABEL);
  });
});

describe('defaultTitle', () => {
  it('reprend le nom du shell quand il est libre', () => {
    expect(defaultTitle('bash', [])).toBe('bash');
    expect(defaultTitle('bash', ['powershell', 'cmd'])).toBe('bash');
  });

  it('numérote à partir de 2 quand le nom est pris', () => {
    expect(defaultTitle('bash', ['bash'])).toBe('bash 2');
    expect(defaultTitle('bash', ['bash', 'bash 2'])).toBe('bash 3');
  });

  it('réutilise le premier numéro libéré par une fermeture', () => {
    expect(defaultTitle('bash', ['bash', 'bash 3'])).toBe('bash 2');
  });

  it('reprend le nom nu dès qu’il est libre, même si des numéros restent pris', () => {
    expect(defaultTitle('bash', ['bash 2', 'bash 3'])).toBe('bash');
  });

  it('compare sans tenir compte de la casse ni des espaces autour', () => {
    expect(defaultTitle('bash', ['Bash', ' BASH 2 '])).toBe('bash 3');
  });

  it('ne confond pas un titre renommé qui commence pareil', () => {
    expect(defaultTitle('bash', ['bash de test', 'bash2'])).toBe('bash');
  });
});

describe('cleanTitle', () => {
  it('retire les espaces autour et réduit les espaces multiples', () => {
    expect(cleanTitle('  serveur   de  dev ')).toBe('serveur de dev');
  });

  it('aplatit les retours à la ligne et les tabulations d’un texte collé', () => {
    expect(cleanTitle('build\r\n\twatch')).toBe('build watch');
  });

  it('retire les caractères de contrôle et les marques invisibles', () => {
    expect(cleanTitle('a\u0000b\u001b[31mc')).toBe('a b [31mc');
    expect(cleanTitle('\u202egnp.exe\u202c')).toBe('gnp.exe');
    expect(cleanTitle('zéro\u200blargeur\ufeff')).toBe('zéro largeur');
  });

  it('abandonne un titre vide ou fait seulement d’invisibles', () => {
    for (const input of ['', '   ', '\n\t', '\u200b\u200e']) {
      expect(cleanTitle(input)).toBeNull();
    }
  });

  it('conserve les accents et la ponctuation', () => {
    expect(cleanTitle('Tests « unitaires » — été')).toBe('Tests « unitaires » — été');
  });

  it('borne la longueur sans laisser d’espace final', () => {
    const cleaned = cleanTitle(`${'a'.repeat(TITLE_MAX_LENGTH - 1)} suite`);

    expect(cleaned).toBe('a'.repeat(TITLE_MAX_LENGTH - 1));
  });

  it('ne coupe jamais un caractère hors du plan de base en deux', () => {
    const cleaned = cleanTitle('\u{1f9ea}'.repeat(TITLE_MAX_LENGTH + 5));

    expect(cleaned).toBe('\u{1f9ea}'.repeat(TITLE_MAX_LENGTH));
  });

  it('laisse intact un titre qui tient juste', () => {
    const title = 'b'.repeat(TITLE_MAX_LENGTH);

    expect(cleanTitle(title)).toBe(title);
  });
});
