export function localServerUrl(raw: string): string | null {
  const text = raw.trim();
  if (!URL.canParse(text)) return null;
  const url = new URL(text);
  if (
    (url.protocol !== 'http:' && url.protocol !== 'https:') ||
    !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) ||
    url.username || url.password
  ) return null;
  return url.href;
}

export function serverUrlFromOutput(output: string): string | null {
  const cleaned = output.replace(/\u001b\[[0-?]*[ -/]*[@-~]/g, ''); // eslint-disable-line no-control-regex
  const addresses = cleaned.match(/https?:\/\/(?:localhost|127\.0\.0\.1|\[::1\]):\d+(?:\/[^\s<>"']*)?(?=[\s<>"'])/gi) ?? [];
  for (const address of addresses) {
    const url = localServerUrl(address);
    if (url) return url;
  }
  return null;
}
