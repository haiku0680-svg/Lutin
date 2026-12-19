import { expect, it, vi } from 'vitest';
import { api } from '@/api/endpoints';
import type { ModelInfo } from '@/api/types';
vi.hoisted(() => {
  vi.stubGlobal('localStorage', { getItem: () => null });
  vi.stubGlobal('document', { documentElement: { dataset: {}, style: {} } });
});
import { useAppStore } from './app-store';

it('relit automatiquement le catalogue vide au premier démarrage', async () => {
  vi.useFakeTimers();
  try {
    const model = { id: 'test-free', enabled: true, type: 'chat' } as ModelInfo;
    const list = vi.spyOn(api.models, 'list').mockResolvedValueOnce([]).mockResolvedValue([model]);
    vi.spyOn(api.models, 'default').mockResolvedValueOnce(null).mockResolvedValue(model);
    vi.spyOn(api.agents, 'list').mockResolvedValue([]);
    vi.spyOn(api.commands, 'list').mockResolvedValue([]);
    const loading = useAppStore.getState().loadCatalog(null);
    await vi.advanceTimersByTimeAsync(750);
    await loading;
    expect(list).toHaveBeenCalledTimes(2);
    expect(useAppStore.getState().catalog).toMatchObject({
      status: 'ready', models: [model], defaultModel: model,
    });
  } finally {
    vi.restoreAllMocks();
    vi.useRealTimers();
  }
});
