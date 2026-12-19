import { describe, expect, it } from 'vitest';
import { version as bundleVersion } from '@/../src-tauri/tauri.conf.json';
import { linkLabel, LUTIN_VERSION, OPENCODE_DOCS_URL, OPENHOP_DOWNLOAD_URL, OPENHOP_URL } from '@/features/settings/app-info';

describe('version de Lutin', () => {
  it('est un numéro de version complet', () => {
    expect(LUTIN_VERSION).toMatch(/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/);
  });

  it('est la même que celle de l’application de bureau', () => {
    // « À propos » lit package.json ; l'installeur, lui, porte la version de tauri.conf.json.
    expect(LUTIN_VERSION).toBe(bundleVersion);
  });
});

describe('liens openhop', () => {
  it('pointent vers openhop.cfd en https', () => {
    expect(new URL(OPENHOP_URL).href).toBe('https://openhop.cfd/');
    expect(new URL(OPENHOP_DOWNLOAD_URL).href).toBe('https://openhop.cfd/download/openhop.exe');
  });
});

describe('lien vers la documentation', () => {
  it('pointe vers une adresse https', () => {
    expect(new URL(OPENCODE_DOCS_URL).protocol).toBe('https:');
  });

  it('s’affiche sans protocole ni barre finale', () => {
    expect(linkLabel(OPENCODE_DOCS_URL)).toBe('opencode.ai/docs');
    expect(linkLabel('https://exemple.test/')).toBe('exemple.test');
    expect(linkLabel('exemple.test/page')).toBe('exemple.test/page');
  });
});
