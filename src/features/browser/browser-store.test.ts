import { describe, expect, it, vi } from 'vitest';
import { browserAddress, webAddress } from '@/features/browser/browser-store';

vi.mock('@/state/app-store', () => ({ useAppStore: {} }));
vi.mock('@/platform/backend', () => ({ isDesktop: () => false }));

describe('browser navigation', () => {
  it('opens external websites over HTTPS and recognizes local development addresses', () => {
    expect(webAddress('  www.youtube.com  ')).toBe('https://www.youtube.com/');
    expect(webAddress('localhost:5173')).toBe('http://localhost:5173/');
    expect(webAddress('https://example.org/a?b=c')).toBe('https://example.org/a?b=c');
  });

  it('rejects local files, injected scripts, credentials and app-only origins', () => {
    for (const address of ['', 'youtube', 'file:///C:/Windows', 'javascript:void(0)', 'https://x:y@example.org', 'http://tauri.localhost/']) {
      expect(webAddress(address)).toBeNull();
    }
  });

  it('turns plain words into a web search but keeps invalid schemes out', () => {
    expect(browserAddress('youtube')).toBe('https://duckduckgo.com/?q=youtube');
    expect(browserAddress('typescript tauri')).toBe('https://duckduckgo.com/?q=typescript%20tauri');
    expect(browserAddress('https://example.org')).toBe('https://example.org/');
    expect(browserAddress('javascript:alert(1)')).toBeNull();
    expect(browserAddress('   ')).toBeNull();
  });
});
