import { api } from '@/api/endpoints';
import { readRepository, UNKNOWN_REPOSITORY, type Repository } from '@/features/diff/repository';
import { useResource } from '@/lib/use-resource';
import { useServerEvent } from '@/state/event-bus';

const BRANCH_EVENTS = ['vcs.branch.updated'] as const;

/** État du dépôt git de `directory`, tenu à jour quand la branche change. */
export function useRepository(directory: string): Repository {
  const vcs = useResource(`diff-repository|${directory}`, async (signal) =>
    readRepository(await api.vcs.info(directory, signal)),
  );
  useServerEvent(BRANCH_EVENTS, vcs.reload);
  return vcs.data ?? UNKNOWN_REPOSITORY;
}
