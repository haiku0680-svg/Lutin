/** Tests de `permission-text.ts` : intitulés des demandes et raccourcis de réponse. */
import { describe, expect, it } from 'vitest';
import { PERMISSION_KEYS, permissionTitle, replyForKey } from '@/features/composer/permission-text';

describe('permissionTitle', () => {
  it.each<[string, string]>([
    ['shell', 'Exécuter une commande'],
    ['edit', 'Modifier un fichier'],
    ['webfetch', 'Consulter une page web'],
    ['external_directory', 'Accéder à un dossier hors du projet'],
  ])('traduit l’action « %s »', (action, expected) => {
    expect(permissionTitle(action)).toBe(expected);
  });

  it('nomme tel quel un outil inconnu', () => {
    expect(permissionTitle('github_create_issue')).toBe('Utiliser l’outil github_create_issue');
  });

  it('ne prend pas un nom hérité d’Object pour une action connue', () => {
    expect(permissionTitle('constructor')).toBe('Utiliser l’outil constructor');
  });

  it('reste lisible sans nom d’action', () => {
    expect(permissionTitle('  ')).toBe('Utiliser un outil');
  });
});

describe('replyForKey', () => {
  it('associe chaque raccourci à sa réponse, sans tenir compte de la casse', () => {
    expect(replyForKey('a')).toBe('once');
    expect(replyForKey('A')).toBe('once');
    expect(replyForKey('t')).toBe('always');
    expect(replyForKey('r')).toBe('reject');
  });

  it('ignore les autres touches', () => {
    expect(replyForKey('Enter')).toBeNull();
    expect(replyForKey('o')).toBeNull();
    expect(replyForKey('')).toBeNull();
  });

  it('les trois raccourcis sont distincts', () => {
    expect(new Set(Object.values(PERMISSION_KEYS)).size).toBe(3);
  });
});
