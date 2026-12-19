import type { GoalMode } from '@/features/goals/goal-model';
import type { ModelRef } from '@/api/types';
import { isString, loadPreference, savePreference } from '@/lib/storage';
import { normalizePath } from '@/lib/path';

const key = (directory: string): string => 'goal.project:' + normalizePath(directory).toLowerCase();

export function projectGoalMemory(directory: string): string {
  return loadPreference(key(directory), '', isString);
}

export function saveProjectGoalMemory(directory: string, notes: string): void {
  savePreference(key(directory), notes.trim().slice(0, 4000));
}

function isModel(value: unknown): value is ModelRef | null {
  if (value === null) return true;
  if (typeof value !== 'object') return false;
  const model = value as Partial<ModelRef>;
  return typeof model.id === 'string' && typeof model.providerID === 'string';
}

export function projectGoalModel(directory: string, mode: GoalMode | 'review'): ModelRef | null {
  return loadPreference(key(directory) + '.model:' + mode, null, isModel);
}

export function saveProjectGoalModel(directory: string, mode: GoalMode | 'review', model: ModelRef | null): void {
  savePreference(key(directory) + '.model:' + mode, model);
}
