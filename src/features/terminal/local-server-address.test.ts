import { describe, expect, it } from 'vitest';
import { localServerUrl, serverUrlFromOutput } from '@/features/terminal/local-server-address';

describe('dev server address', () => {
  it('uses a complete loopback URL from terminal output', () => {
    expect(serverUrlFromOutput('Local: http://localhost:51')).toBeNull();
    expect(serverUrlFromOutput('Local: \u001b[33mhttp://localhost:5173/\u001b[0m\r\n')).toBe('http://localhost:5173/');
  });

  it('rejects credentials, host lookalikes and non-web URLs', () => {
    for (const address of ['http://localhost.example:3000', 'http://user@localhost:3000', 'file:///C:/project']) {
      expect(localServerUrl(address)).toBeNull();
    }
  });
});
