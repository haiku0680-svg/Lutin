/** Assemble des noms de classes CSS en ignorant les valeurs fausses : `cx('a', actif && 'b')`. */
export function cx(...parts: (string | false | null | undefined)[]): string {
  let result = '';
  for (const part of parts) {
    if (part) result = result ? `${result} ${part}` : part;
  }
  return result;
}
