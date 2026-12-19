import type { ModelInfo } from '@/api/types';
import { isFreeModel } from '@/features/composer/models';

const TOOL_INTENT = /\b(code|coder|projet|repo|repository|fichier|dossier|folder|terminal|commande|browser|browse|navigateur|recherche|cherche|ouvre|installe|modifie|corrige|debug|test|build|compile|reverse|analyse|outil|mcp|goal|impl[eé]mente|cr[eé]e)\b/i;
const IMAGE_INTENT = /\b(image|photo|capture|screenshot|visuel|dessin|illustration)\b/i;
/** Empêche le serveur de réserver 256k tokens de sortie sur OpenRouter, souvent inabordables. */
export const AUTO_MAX_OUTPUT_TOKENS = 8_192;

/** OpenCode serve is launched with a max_tokens=8,192 body cap for OpenRouter. */
function hasBoundedAutoOutput(model: ModelInfo): boolean {
  if (model.providerID === 'opencode') return model.limit.output > 0 && (model.id.endsWith('-free') || model.id === 'big-pickle');
  if (model.providerID === 'openrouter' && !model.id.endsWith(':free') && model.id !== 'openrouter/free') return false;
  return model.limit.output > 0
    && (model.limit.output <= AUTO_MAX_OUTPUT_TOKENS || model.providerID === 'openrouter');
}

export interface AutoModelRequirements {
  hasImage?: boolean;
  requiresTools?: boolean;
}

/** Choisit un modèle gratuit actif selon les capacités requises et les limites publiées. */
export function chooseAutoModel(models: readonly ModelInfo[], prompt: string, requirements: AutoModelRequirements = {}): ModelInfo | null {
  const needsTools = TOOL_INTENT.test(prompt) || requirements.requiresTools === true;
  const needsImage = requirements.hasImage === true || IMAGE_INTENT.test(prompt);
  const candidates = models.filter((model) =>
    model.enabled && model.status === 'active' && isFreeModel(model)
      && hasBoundedAutoOutput(model)
      && (!needsTools || model.capabilities.tools)
      && (!needsImage || model.capabilities.input.includes('image')),
  );

  // Le catalogue ne fournit pas de classement de qualité fiable : capacités d'abord,
  // puis contexte et fraîcheur du modèle comme critères transparents de départage.
  return candidates.sort((a, b) =>
    b.limit.context - a.limit.context
      || b.time.released - a.time.released
      || a.name.localeCompare(b.name),
  )[0] ?? null;
}
