/** Tests de `form-logic.ts` : valeurs de départ, conditions, validation et réponse. */
import { describe, expect, it } from 'vitest';
import type { FormField, FormInfo, FormMultiselectField, FormStringField } from '@/api/types';
import {
  activeKeys,
  buildAnswer,
  displayedFields,
  externalLink,
  fieldConstraint,
  fieldTitle,
  hasOptions,
  initialInput,
  initialInputs,
  inputValue,
  parseNumber,
  toISODateTime,
  validateField,
  validateForm,
  type FieldInput,
  type FormInputs,
} from '@/features/composer/form-logic';

const form = (...fields: FormField[]): FormInfo => ({ id: 'frm_1', sessionID: 'ses_1', title: 'Question', fields });

const text = (value: string): FieldInput => ({ kind: 'text', value });
const choice = (selected: string | null, other?: string): FieldInput => ({
  kind: 'choice',
  selected,
  custom: other !== undefined,
  other: other ?? '',
});
const toggle = (value: boolean | null): FieldInput => ({ kind: 'toggle', value });
const multi = (selected: string[], other = ''): FieldInput => ({ kind: 'multi', selected, other });

const OPTIONS = [
  { value: 'npm', label: 'npm' },
  { value: 'pnpm', label: 'pnpm' },
  { value: 'bun', label: 'Bun', description: 'Plus rapide' },
];

const manager: FormStringField = { key: 'manager', type: 'string', options: OPTIONS };
const tools: FormMultiselectField = { key: 'tools', type: 'multiselect', options: OPTIONS };

describe('parseNumber', () => {
  it.each<[string, number]>([
    ['42', 42],
    ['-3', -3],
    ['+7', 7],
    ['3,5', 3.5],
    ['3.5', 3.5],
    ['1 250,5', 1250.5],
    ['1\u202f250', 1250],
    ['.5', 0.5],
    ['5.', 5],
    ['−2', -2],
  ])('lit %j', (input, expected) => {
    expect(parseNumber(input)).toBe(expected);
  });

  it.each(['', 'abc', '1,2,3', '1e3', '12 ans', '--1', ',', 'Infinity', 'NaN'])('refuse %j', (input) => {
    expect(parseNumber(input)).toBeNull();
  });
});

describe('toISODateTime', () => {
  it('convertit une date et heure locales en instant ISO', () => {
    const iso = toISODateTime('2026-12-03T14:30');
    expect(iso).not.toBeNull();
    expect(new Date(iso ?? '').getTime()).toBe(new Date(2026, 11, 3, 14, 30).getTime());
    expect(iso).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
  });

  it.each(['', 'demain', '2026-12-03', '03/12/2026 14:30'])('refuse %j', (input) => {
    expect(toISODateTime(input)).toBeNull();
  });
});

describe('fieldTitle / hasOptions', () => {
  it('prend le titre, à défaut la clé', () => {
    expect(fieldTitle({ key: 'name', type: 'string', title: 'Nom du projet' })).toBe('Nom du projet');
    expect(fieldTitle({ key: 'name', type: 'string' })).toBe('name');
    expect(fieldTitle({ key: 'name', type: 'string', title: '   ' })).toBe('name');
  });

  it('un champ texte n’est une liste que s’il a des options', () => {
    expect(hasOptions(manager)).toBe(true);
    expect(hasOptions({ key: 'a', type: 'string' })).toBe(false);
    expect(hasOptions({ key: 'a', type: 'string', options: [] })).toBe(false);
  });
});

describe('initialInput', () => {
  it('texte libre : la valeur par défaut, sinon vide', () => {
    expect(initialInput({ key: 'a', type: 'string', default: 'lutin' })).toEqual(text('lutin'));
    expect(initialInput({ key: 'a', type: 'string' })).toEqual(text(''));
  });

  it('options : présélectionne l’option par défaut', () => {
    expect(initialInput({ ...manager, default: 'pnpm' })).toEqual(choice('pnpm'));
    expect(initialInput(manager)).toEqual(choice(null));
  });

  it('options : une valeur par défaut hors liste devient la saisie libre, si elle est permise', () => {
    expect(initialInput({ ...manager, custom: true, default: 'yarn' })).toEqual(choice(null, 'yarn'));
    expect(initialInput({ ...manager, default: 'yarn' })).toEqual(choice(null));
  });

  it('nombre : écrit à la française, sans séparateur de milliers', () => {
    expect(initialInput({ key: 'n', type: 'number', default: 1250.5 })).toEqual(text('1250,5'));
    expect(initialInput({ key: 'n', type: 'integer', default: 3 })).toEqual(text('3'));
    expect(initialInput({ key: 'n', type: 'integer' })).toEqual(text(''));
  });

  it('booléen : oui, non, ou pas encore de choix', () => {
    expect(initialInput({ key: 'b', type: 'boolean', default: false })).toEqual(toggle(false));
    expect(initialInput({ key: 'b', type: 'boolean' })).toEqual(toggle(null));
  });

  it('choix multiples : coche les valeurs par défaut connues', () => {
    expect(initialInput({ ...tools, default: ['bun', 'npm', 'inconnu'] })).toEqual(multi(['bun', 'npm']));
    expect(initialInput({ ...tools, custom: true, default: ['npm', 'yarn'] })).toEqual(multi(['npm'], 'yarn'));
    expect(initialInput(tools)).toEqual(multi([]));
  });

  it('date : ne garde qu’une valeur par défaut bien formée', () => {
    expect(initialInput({ key: 'd', type: 'string', format: 'date', default: '2026-12-03' })).toEqual(text('2026-12-03'));
    expect(initialInput({ key: 'd', type: 'string', format: 'date', default: 'demain' })).toEqual(text(''));
  });

  it('date et heure : la valeur par défaut revient à son instant d’origine', () => {
    const input = initialInput({ key: 'd', type: 'string', format: 'date-time', default: '2026-12-03T14:30:00.000Z' });
    expect(input?.kind).toBe('text');
    const local = input?.kind === 'text' ? input.value : '';
    expect(toISODateTime(local)).toBe('2026-12-03T14:30:00.000Z');
  });

  it('étape externe : rien à saisir', () => {
    expect(initialInput({ key: 'login', type: 'external', url: 'https://exemple.fr' })).toBeNull();
  });

  it('type de champ inconnu : rien à saisir plutôt qu’une erreur', () => {
    expect(initialInput({ key: 'x', type: 'couleur' } as unknown as FormField)).toBeNull();
  });
});

describe('initialInputs', () => {
  it('prépare un état par champ saisissable', () => {
    const inputs = initialInputs(
      form(
        { key: 'name', type: 'string', default: 'lutin' },
        { key: 'ok', type: 'boolean' },
        { key: 'login', type: 'external', url: 'https://exemple.fr' },
      ),
    );
    expect(inputs).toEqual({ name: text('lutin'), ok: toggle(null) });
  });
});

describe('inputValue', () => {
  it('texte : sans ses blancs de bord ; vide = sans réponse', () => {
    expect(inputValue({ key: 'a', type: 'string' }, text('  oui  '))).toBe('oui');
    expect(inputValue({ key: 'a', type: 'string' }, text('   '))).toBeUndefined();
  });

  it('nombre : un vrai nombre ; illisible = sans réponse', () => {
    expect(inputValue({ key: 'n', type: 'number' }, text('3,5'))).toBe(3.5);
    expect(inputValue({ key: 'n', type: 'integer' }, text('abc'))).toBeUndefined();
  });

  it('date et heure : l’instant ISO', () => {
    expect(inputValue({ key: 'd', type: 'string', format: 'date-time' }, text('2026-12-03T14:30'))).toBe(
      new Date(2026, 11, 3, 14, 30).toISOString(),
    );
  });

  it('choix : l’option, ou la saisie libre quand « Autre » est choisi', () => {
    expect(inputValue(manager, choice('bun'))).toBe('bun');
    expect(inputValue(manager, choice(null))).toBeUndefined();
    expect(inputValue({ ...manager, custom: true }, choice('bun', ' yarn '))).toBe('yarn');
    expect(inputValue({ ...manager, custom: true }, choice('bun', '  '))).toBeUndefined();
  });

  it('booléen : faux est une réponse, « pas encore choisi » n’en est pas une', () => {
    expect(inputValue({ key: 'b', type: 'boolean' }, toggle(false))).toBe(false);
    expect(inputValue({ key: 'b', type: 'boolean' }, toggle(null))).toBeUndefined();
  });

  it('choix multiples : dans l’ordre des options, saisie libre à la fin', () => {
    expect(inputValue(tools, multi(['bun', 'npm']))).toEqual(['npm', 'bun']);
    expect(inputValue({ ...tools, custom: true }, multi(['bun'], ' yarn '))).toEqual(['bun', 'yarn']);
    expect(inputValue({ ...tools, custom: true }, multi(['bun'], 'bun'))).toEqual(['bun']);
  });

  it('choix multiples : rien de coché = sans réponse ; saisie libre ignorée si elle n’est pas permise', () => {
    expect(inputValue(tools, multi([]))).toBeUndefined();
    expect(inputValue(tools, multi([], 'yarn'))).toBeUndefined();
  });

  it('sans état de saisie, pas de valeur', () => {
    expect(inputValue({ key: 'a', type: 'string' }, undefined)).toBeUndefined();
  });
});

describe('conditions d’affichage', () => {
  const fields: FormField[] = [
    { key: 'deploy', type: 'boolean' },
    { key: 'target', type: 'string', options: OPTIONS, when: [{ key: 'deploy', op: 'eq', value: true }] },
    { key: 'reason', type: 'string', when: [{ key: 'deploy', op: 'neq', value: true }] },
  ];
  const keys = (inputs: FormInputs): string[] => displayedFields(form(...fields), inputs).map((field) => field.key);

  it('« eq » : le champ n’apparaît qu’une fois la bonne réponse donnée', () => {
    expect(keys({ deploy: toggle(null) })).toEqual(['deploy', 'reason']);
    expect(keys({ deploy: toggle(true) })).toEqual(['deploy', 'target']);
    expect(keys({ deploy: toggle(false) })).toEqual(['deploy', 'reason']);
  });

  it('compare souplement nombres, booléens et textes', () => {
    const numeric = form(
      { key: 'count', type: 'integer' },
      { key: 'detail', type: 'string', when: [{ key: 'count', op: 'eq', value: 2 }] },
      { key: 'flag', type: 'string', options: [{ value: 'true', label: 'Oui' }] },
      { key: 'more', type: 'string', when: [{ key: 'flag', op: 'eq', value: true }] },
    );
    const shown = displayedFields(numeric, { count: text('2'), flag: choice('true') }).map((field) => field.key);
    expect(shown).toEqual(['count', 'detail', 'flag', 'more']);
  });

  it('sur un choix multiple, « eq » veut dire « contient »', () => {
    const multiForm = form(tools, { key: 'lock', type: 'boolean', when: [{ key: 'tools', op: 'eq', value: 'bun' }] });
    expect(displayedFields(multiForm, { tools: multi(['npm', 'bun']) }).map((field) => field.key)).toEqual(['tools', 'lock']);
    expect(displayedFields(multiForm, { tools: multi(['npm']) }).map((field) => field.key)).toEqual(['tools']);
  });

  it('toutes les conditions d’un champ doivent être remplies', () => {
    const both = form(
      { key: 'a', type: 'boolean' },
      { key: 'b', type: 'boolean' },
      {
        key: 'c',
        type: 'string',
        when: [
          { key: 'a', op: 'eq', value: true },
          { key: 'b', op: 'eq', value: true },
        ],
      },
    );
    expect(activeKeys(both, { a: toggle(true), b: toggle(false) }).has('c')).toBe(false);
    expect(activeKeys(both, { a: toggle(true), b: toggle(true) }).has('c')).toBe(true);
  });

  it('un champ hors jeu compte comme sans réponse pour ceux qui en dépendent', () => {
    const chain = form(
      { key: 'a', type: 'boolean' },
      { key: 'b', type: 'string', when: [{ key: 'a', op: 'eq', value: true }] },
      { key: 'c', type: 'string', when: [{ key: 'b', op: 'eq', value: 'oui' }] },
    );
    // « b » garde sa saisie, mais n'est plus en jeu dès que « a » repasse à non.
    const inputs: FormInputs = { a: toggle(false), b: text('oui'), c: text('') };
    expect([...activeKeys(chain, inputs)]).toEqual(['a']);
    expect([...activeKeys(chain, { ...inputs, a: toggle(true) })]).toEqual(['a', 'b', 'c']);
  });

  it('un champ masqué répond sa valeur par défaut, sans jamais s’afficher', () => {
    const hidden = form(
      { key: 'mode', type: 'string', hidden: true, default: 'expert' },
      { key: 'detail', type: 'string', when: [{ key: 'mode', op: 'eq', value: 'expert' }] },
    );
    expect(displayedFields(hidden, {}).map((field) => field.key)).toEqual(['detail']);
  });

  it('une condition sur un champ inexistant : « eq » jamais vraie, « neq » toujours', () => {
    const ghost = form(
      { key: 'a', type: 'string', when: [{ key: 'fantôme', op: 'eq', value: 'x' }] },
      { key: 'b', type: 'string', when: [{ key: 'fantôme', op: 'neq', value: 'x' }] },
    );
    expect(displayedFields(ghost, {}).map((field) => field.key)).toEqual(['b']);
  });

  it('des conditions en boucle ne bloquent pas l’évaluation', () => {
    const loop = form(
      { key: 'a', type: 'string', when: [{ key: 'b', op: 'eq', value: 'x' }] },
      { key: 'b', type: 'string', when: [{ key: 'a', op: 'eq', value: 'x' }] },
    );
    expect(() => activeKeys(loop, { a: text('x'), b: text('x') })).not.toThrow();
  });

  it('une étape externe est toujours affichée', () => {
    const external = form({ key: 'login', type: 'external', url: 'https://exemple.fr', title: 'Se connecter' });
    expect(displayedFields(external, {})).toHaveLength(1);
  });
});

describe('validateField', () => {
  it('champ obligatoire laissé vide', () => {
    expect(validateField({ key: 'a', type: 'string', required: true }, text('  '))).toBe('Ce champ est obligatoire');
    expect(validateField({ key: 'n', type: 'number', required: true }, text(''))).toBe('Ce champ est obligatoire');
    expect(validateField({ ...manager, required: true }, choice(null))).toBe('Choisissez une option');
    expect(validateField({ ...manager, required: true, custom: true }, choice(null, ' '))).toBe('Précisez votre réponse');
    expect(validateField({ key: 'b', type: 'boolean', required: true }, toggle(null))).toBe('Choisissez oui ou non');
    expect(validateField({ ...tools, required: true }, multi([]))).toBe('Choisissez au moins une option');
  });

  it('champ facultatif laissé vide : rien à redire', () => {
    expect(validateField({ key: 'a', type: 'string', minLength: 3 }, text(''))).toBeNull();
    expect(validateField({ key: 'n', type: 'integer', minimum: 1 }, text(''))).toBeNull();
    expect(validateField(manager, choice(null))).toBeNull();
    expect(validateField({ ...manager, custom: true }, choice(null, ''))).toBeNull();
    expect(validateField({ key: 'b', type: 'boolean' }, toggle(null))).toBeNull();
    expect(validateField({ ...tools, minItems: 2 }, multi([]))).toBeNull();
  });

  it('« non » satisfait un booléen obligatoire', () => {
    expect(validateField({ key: 'b', type: 'boolean', required: true }, toggle(false))).toBeNull();
  });

  it('longueurs minimale et maximale, comptées en caractères', () => {
    expect(validateField({ key: 'a', type: 'string', minLength: 3 }, text('ab'))).toBe('Au moins 3 caractères');
    expect(validateField({ key: 'a', type: 'string', minLength: 1 }, text('ab'))).toBeNull();
    expect(validateField({ key: 'a', type: 'string', maxLength: 1 }, text('ab'))).toBe('Au plus 1 caractère');
    // Un émoji hors du plan de base occupe deux unités UTF-16 mais ne compte que pour un.
    expect(validateField({ key: 'a', type: 'string', maxLength: 2 }, text('a\u{1F600}'))).toBeNull();
  });

  it('motif attendu', () => {
    const field: FormStringField = { key: 'tag', type: 'string', pattern: '^v\\d+\\.\\d+$' };
    expect(validateField(field, text('v1.2'))).toBeNull();
    expect(validateField(field, text('1.2'))).toBe('Le format attendu n’est pas respecté');
  });

  it('un motif illisible ne bloque pas la réponse', () => {
    expect(validateField({ key: 'a', type: 'string', pattern: '(' }, text('abc'))).toBeNull();
  });

  it.each<[FormStringField['format'], string, string | null]>([
    ['email', 'moi@exemple.fr', null],
    ['email', 'moi@exemple', 'Adresse e-mail invalide'],
    ['uri', 'https://exemple.fr/a?b=1', null],
    ['uri', 'exemple.fr', 'Adresse web invalide'],
    ['date', '2026-12-03', null],
    ['date', '2026-02-31', 'Date invalide'],
    ['date', '03/12/2026', 'Date invalide'],
    ['date-time', '2026-12-03T14:30', null],
    ['date-time', 'demain matin', 'Date et heure invalides'],
  ])('format %s : %j', (format, value, expected) => {
    expect(validateField({ key: 'a', type: 'string', format }, text(value))).toBe(expected);
  });

  it('la saisie libre d’un choix suit les mêmes règles que le texte', () => {
    const field: FormStringField = { ...manager, custom: true, maxLength: 4 };
    expect(validateField(field, choice(null, 'yarn'))).toBeNull();
    expect(validateField(field, choice(null, 'yarn berry'))).toBe('Au plus 4 caractères');
  });

  it('nombres : saisie illisible, entier attendu, bornes', () => {
    expect(validateField({ key: 'n', type: 'number' }, text('abc'))).toBe('Saisissez un nombre');
    expect(validateField({ key: 'n', type: 'integer' }, text('abc'))).toBe('Saisissez un nombre entier');
    expect(validateField({ key: 'n', type: 'integer' }, text('2,5'))).toBe('Saisissez un nombre entier');
    expect(validateField({ key: 'n', type: 'number' }, text('2,5'))).toBeNull();
    expect(validateField({ key: 'n', type: 'integer', minimum: 1, maximum: 10 }, text('0'))).toBe('Valeur minimale : 1');
    expect(validateField({ key: 'n', type: 'integer', minimum: 1, maximum: 10 }, text('11'))).toBe('Valeur maximale : 10');
    expect(validateField({ key: 'n', type: 'integer', minimum: 1, maximum: 10 }, text('10'))).toBeNull();
    expect(validateField({ key: 'n', type: 'number', minimum: 0.5 }, text('0,25'))).toBe('Valeur minimale : 0,5');
  });

  it('nombres : zéro est une borne comme une autre', () => {
    expect(validateField({ key: 'n', type: 'integer', minimum: 0 }, text('-1'))).toBe('Valeur minimale : 0');
    expect(validateField({ key: 'n', type: 'integer', maximum: 0 }, text('1'))).toBe('Valeur maximale : 0');
  });

  it('choix multiples : nombre minimal et maximal de choix', () => {
    expect(validateField({ ...tools, minItems: 2 }, multi(['npm']))).toBe('Choisissez au moins 2 options');
    expect(validateField({ ...tools, maxItems: 1 }, multi(['npm', 'bun']))).toBe('Choisissez au plus 1 option');
    expect(validateField({ ...tools, minItems: 1, maxItems: 2 }, multi(['npm', 'bun']))).toBeNull();
    expect(validateField({ ...tools, custom: true, maxItems: 1 }, multi(['npm'], 'yarn'))).toBe('Choisissez au plus 1 option');
  });

  it('une étape externe ne se valide pas', () => {
    expect(validateField({ key: 'login', type: 'external', url: 'https://exemple.fr' }, undefined)).toBeNull();
  });
});

describe('validateForm', () => {
  it('rend une erreur par champ fautif, rien pour les autres', () => {
    const errors = validateForm(
      form({ key: 'name', type: 'string', required: true }, { key: 'count', type: 'integer', maximum: 5 }, { key: 'ok', type: 'boolean' }),
      { name: text(''), count: text('9'), ok: toggle(null) },
    );
    expect(errors).toEqual({ name: 'Ce champ est obligatoire', count: 'Valeur maximale : 5' });
  });

  it('ne vérifie pas un champ que sa condition retire de l’écran', () => {
    const conditional = form(
      { key: 'deploy', type: 'boolean' },
      { key: 'target', type: 'string', required: true, when: [{ key: 'deploy', op: 'eq', value: true }] },
    );
    expect(validateForm(conditional, { deploy: toggle(false), target: text('') })).toEqual({});
    expect(validateForm(conditional, { deploy: toggle(true), target: text('') })).toEqual({ target: 'Ce champ est obligatoire' });
  });

  it('ne vérifie pas un champ masqué', () => {
    expect(validateForm(form({ key: 'mode', type: 'string', hidden: true, required: true }), { mode: text('') })).toEqual({});
  });
});

describe('fieldConstraint', () => {
  it('rappelle les bornes d’un nombre', () => {
    expect(fieldConstraint({ key: 'n', type: 'integer', minimum: 1, maximum: 10 })).toBe('De 1 à 10');
    expect(fieldConstraint({ key: 'n', type: 'integer', minimum: 0 })).toBe('0 au minimum');
    expect(fieldConstraint({ key: 'n', type: 'number', maximum: 2.5 })).toBe('2,5 au maximum');
    expect(fieldConstraint({ key: 'n', type: 'number' })).toBeNull();
  });

  it('rappelle le nombre de choix attendus', () => {
    expect(fieldConstraint({ ...tools, minItems: 1, maxItems: 2 })).toBe('De 1 à 2 choix');
    expect(fieldConstraint({ ...tools, minItems: 2, maxItems: 2 })).toBe('2 choix');
    expect(fieldConstraint({ ...tools, minItems: 2 })).toBe('2 choix au minimum');
    expect(fieldConstraint({ ...tools, maxItems: 1 })).toBe('1 choix au maximum');
    expect(fieldConstraint({ ...tools, minItems: 0 })).toBeNull();
    expect(fieldConstraint(tools)).toBeNull();
  });

  it('ne dit rien des autres champs', () => {
    expect(fieldConstraint({ key: 'a', type: 'string', maxLength: 3 })).toBeNull();
  });
});

describe('buildAnswer', () => {
  it('donne à chaque champ répondu sa valeur typée', () => {
    const answer = buildAnswer(
      form(
        { key: 'name', type: 'string' },
        { key: 'count', type: 'integer' },
        { key: 'ratio', type: 'number' },
        { key: 'ok', type: 'boolean' },
        manager,
        tools,
        { key: 'login', type: 'external', url: 'https://exemple.fr' },
      ),
      { name: text(' lutin '), count: text('3'), ratio: text('0,5'), ok: toggle(false), manager: choice('bun'), tools: multi(['pnpm', 'npm']) },
    );
    expect(answer).toEqual({ name: 'lutin', count: 3, ratio: 0.5, ok: false, manager: 'bun', tools: ['npm', 'pnpm'] });
  });

  it('omet les champs facultatifs laissés sans réponse', () => {
    const answer = buildAnswer(form({ key: 'name', type: 'string' }, { key: 'ok', type: 'boolean' }, tools), {
      name: text(''),
      ok: toggle(null),
      tools: multi([]),
    });
    expect(answer).toEqual({});
  });

  it('omet les champs que leur condition met hors jeu, même s’ils gardent une saisie', () => {
    const conditional = form(
      { key: 'deploy', type: 'boolean' },
      { key: 'target', type: 'string', when: [{ key: 'deploy', op: 'eq', value: true }] },
    );
    expect(buildAnswer(conditional, { deploy: toggle(false), target: text('prod') })).toEqual({ deploy: false });
    expect(buildAnswer(conditional, { deploy: toggle(true), target: text('prod') })).toEqual({ deploy: true, target: 'prod' });
  });

  it('joint la valeur par défaut des champs masqués', () => {
    const hidden = form(
      { key: 'mode', type: 'string', hidden: true, default: 'expert' },
      { key: 'silent', type: 'boolean', hidden: true },
      { key: 'name', type: 'string' },
    );
    expect(buildAnswer(hidden, { name: text('lutin') })).toEqual({ mode: 'expert', name: 'lutin' });
  });

  it('part des valeurs par défaut quand l’utilisateur ne touche à rien', () => {
    const defaults = form(
      { key: 'name', type: 'string', default: 'lutin' },
      { ...manager, default: 'pnpm' },
      { key: 'count', type: 'integer', default: 2 },
      { ...tools, default: ['bun'] },
    );
    expect(buildAnswer(defaults, initialInputs(defaults))).toEqual({ name: 'lutin', manager: 'pnpm', count: 2, tools: ['bun'] });
  });
});

describe('externalLink', () => {
  it('accepte les adresses web et montre l’hôte et le chemin, sans paramètres', () => {
    expect(externalLink('https://github.com/login/device?code=AB-12')).toEqual({
      href: 'https://github.com/login/device?code=AB-12',
      label: 'github.com/login/device',
    });
    expect(externalLink('  http://localhost:4096/  ')).toEqual({ href: 'http://localhost:4096/', label: 'localhost:4096' });
  });

  it('montre l’hôte réellement joint, pas celui glissé avant un « @ »', () => {
    expect(externalLink('https://banque.fr@ailleurs.io/compte')?.label).toBe('ailleurs.io/compte');
  });

  it('accepte une adresse de courriel', () => {
    expect(externalLink('mailto:aide@exemple.fr')).toEqual({ href: 'mailto:aide@exemple.fr', label: 'aide@exemple.fr' });
    expect(externalLink('mailto:')).toBeNull();
  });

  it('refuse les autres schémas et ce qui n’est pas une adresse', () => {
    expect(externalLink('javascript:alert(1)')).toBeNull();
    expect(externalLink('file:///C:/Windows/system32')).toBeNull();
    expect(externalLink('ouvrez le navigateur')).toBeNull();
    expect(externalLink('')).toBeNull();
  });
});
