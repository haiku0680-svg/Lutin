/** Tests de `request-queue.ts` : relecture des demandes du serveur et ordre de présentation. */
import { describe, expect, it } from 'vitest';
import type { FormInfo, PermissionRequest } from '@/api/types';
import {
  cleanField,
  cleanForm,
  cleanPermission,
  formTitle,
  pendingRequests,
  requestAnnouncement,
} from '@/features/composer/request-queue';

const permission: PermissionRequest = {
  id: 'per_1',
  sessionID: 'ses_1',
  action: 'shell',
  resources: ['npm run build'],
  save: ['npm run *'],
};

const question: FormInfo = {
  id: 'frm_1',
  sessionID: 'ses_1',
  title: 'Quel gestionnaire de paquets ?',
  fields: [{ key: 'manager', type: 'string', options: [{ value: 'npm', label: 'npm' }] }],
};

describe('cleanPermission', () => {
  it('garde une demande bien formée', () => {
    expect(cleanPermission(permission)).toEqual({ ...permission, message: undefined });
  });

  it('remplace les parties illisibles par des valeurs neutres', () => {
    expect(cleanPermission({ id: 'per_2', sessionID: 'ses_1', action: 7, resources: 'rm -rf', save: [1, 'git *'], message: {} })).toEqual({
      id: 'per_2',
      sessionID: 'ses_1',
      action: '',
      resources: [],
      save: ['git *'],
      message: undefined,
    });
  });

  it('écarte une demande à laquelle on ne pourrait pas répondre', () => {
    expect(cleanPermission({ sessionID: 'ses_1', action: 'shell', resources: [] })).toBeNull();
    expect(cleanPermission({ id: 'per_3', action: 'shell', resources: [] })).toBeNull();
    expect(cleanPermission(null)).toBeNull();
    expect(cleanPermission('per_4')).toBeNull();
  });
});

describe('cleanField', () => {
  it('garde les champs de chaque type connu', () => {
    expect(cleanField({ key: 'name', type: 'string', title: 'Nom', required: true, minLength: 2 })).toMatchObject({
      key: 'name',
      type: 'string',
      title: 'Nom',
      required: true,
      minLength: 2,
    });
    expect(cleanField({ key: 'count', type: 'integer', minimum: 1, maximum: 5, default: 2 })).toMatchObject({
      type: 'integer',
      minimum: 1,
      maximum: 5,
      default: 2,
    });
    expect(cleanField({ key: 'ok', type: 'boolean', default: true })).toMatchObject({ type: 'boolean', default: true });
    expect(cleanField({ key: 'doc', type: 'external', url: 'https://exemple.fr' })).toEqual({
      key: 'doc',
      type: 'external',
      url: 'https://exemple.fr',
      title: undefined,
      description: undefined,
    });
  });

  it('écarte un type inconnu, une clé absente, un lien sans adresse', () => {
    expect(cleanField({ key: 'color', type: 'color' })).toBeNull();
    expect(cleanField({ type: 'string' })).toBeNull();
    expect(cleanField({ key: '', type: 'string' })).toBeNull();
    expect(cleanField({ key: 'doc', type: 'external' })).toBeNull();
    expect(cleanField(['key', 'type'])).toBeNull();
  });

  it('ignore les propriétés du mauvais type plutôt que de les laisser casser l’affichage', () => {
    expect(cleanField({ key: 'name', type: 'string', title: 12, description: null, format: 'phone', maxLength: 'dix', default: 3 })).toEqual({
      key: 'name',
      type: 'string',
      title: undefined,
      description: undefined,
      required: undefined,
      hidden: undefined,
      when: undefined,
      format: undefined,
      minLength: undefined,
      maxLength: undefined,
      pattern: undefined,
      placeholder: undefined,
      default: undefined,
      options: undefined,
      custom: undefined,
    });
  });

  it('relit les options : valeur obligatoire, libellé de secours, pas de doublon', () => {
    const field = cleanField({
      key: 'manager',
      type: 'string',
      options: [{ value: 'npm', label: 'npm' }, { value: 'bun', label: '  ' }, { label: 'sans valeur' }, { value: 'npm', label: 'encore' }, null],
    });
    expect(field).toMatchObject({
      options: [
        { value: 'npm', label: 'npm' },
        { value: 'bun', label: 'bun' },
      ],
    });
  });

  it('un choix multiple sans option n’a de sens qu’avec une saisie libre', () => {
    expect(cleanField({ key: 'tools', type: 'multiselect', options: [] })).toBeNull();
    expect(cleanField({ key: 'tools', type: 'multiselect' })).toBeNull();
    expect(cleanField({ key: 'tools', type: 'multiselect', custom: true })).toMatchObject({ options: [], custom: true });
    expect(cleanField({ key: 'tools', type: 'multiselect', options: [{ value: 'a', label: 'A' }], default: ['a', 4] })).toMatchObject({
      default: ['a'],
    });
  });

  it('ne garde que les conditions d’affichage lisibles', () => {
    const field = cleanField({
      key: 'target',
      type: 'string',
      when: [{ key: 'deploy', op: 'eq', value: true }, { key: 'deploy', op: 'gt', value: 1 }, { op: 'eq', value: 1 }, { key: 'x', op: 'neq', value: [] }],
    });
    expect(field).toMatchObject({ when: [{ key: 'deploy', op: 'eq', value: true }] });
  });
});

describe('cleanForm', () => {
  it('garde une question bien formée', () => {
    expect(cleanForm(question)).toMatchObject({ id: 'frm_1', sessionID: 'ses_1', title: 'Quel gestionnaire de paquets ?' });
    expect(cleanForm(question)?.fields).toHaveLength(1);
  });

  it('écarte les champs illisibles et les clés en double', () => {
    const form = cleanForm({
      id: 'frm_2',
      sessionID: 'ses_1',
      fields: [{ key: 'a', type: 'string' }, { key: 'a', type: 'boolean' }, { key: 'b', type: 'mystère' }, 'c'],
    });
    expect(form?.title).toBe('');
    expect(form?.fields.map((field) => `${field.key}:${field.type}`)).toEqual(['a:string']);
  });

  it('accepte une question sans champ, écarte une question sans identité', () => {
    expect(cleanForm({ id: 'frm_3', sessionID: 'ses_1', title: 'Continuer ?' })?.fields).toEqual([]);
    expect(cleanForm({ id: 'frm_4', title: 'Continuer ?', fields: [] })).toBeNull();
    expect(cleanForm(undefined)).toBeNull();
  });
});

describe('pendingRequests', () => {
  it('présente les permissions avant les questions, chacune dans son ordre d’arrivée', () => {
    const second: PermissionRequest = { ...permission, id: 'per_2' };
    const queue = pendingRequests([permission, second], [question]);
    expect(queue.map((item) => (item.kind === 'permission' ? item.request.id : item.form.id))).toEqual(['per_1', 'per_2', 'frm_1']);
  });

  it('ne compte pas les demandes mal formées', () => {
    const broken = { action: 'shell' } as unknown as PermissionRequest;
    expect(pendingRequests([broken, permission], undefined)).toHaveLength(1);
  });

  it('rien en attente : file vide', () => {
    expect(pendingRequests(undefined, undefined)).toEqual([]);
    expect(pendingRequests([], [])).toEqual([]);
  });
});

describe('formTitle', () => {
  it('reprend le titre de la question, ou un intitulé neutre', () => {
    expect(formTitle({ title: '  Déployer ?  ' })).toBe('Déployer ?');
    expect(formTitle({ title: '   ' })).toBe('Question');
  });
});

describe('requestAnnouncement', () => {
  it('nomme la demande présentée', () => {
    expect(requestAnnouncement({ kind: 'permission', request: permission }, 1)).toBe('Autorisation demandée : Exécuter une commande');
    expect(requestAnnouncement({ kind: 'form', form: question }, 1)).toBe('Question de l’agent : Quel gestionnaire de paquets ?');
  });

  it('dit combien de demandes attendent quand il y en a plusieurs', () => {
    expect(requestAnnouncement({ kind: 'permission', request: permission }, 3)).toBe(
      'Autorisation demandée : Exécuter une commande (3 demandes en attente)',
    );
  });

  it('se tait quand rien n’attend', () => {
    expect(requestAnnouncement(undefined, 0)).toBe('');
  });
});
