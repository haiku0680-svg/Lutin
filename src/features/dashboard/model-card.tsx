import { ChevronDown, ChevronUp } from 'lucide-react';
import { Fragment, useId, useMemo, useState } from 'react';
import type { ModelUsage } from '@/api/types';
import { DashboardCard } from '@/features/dashboard/dashboard-card';
import {
  groupModels,
  isModelMetric,
  MODEL_METRICS,
  rankModels,
  type ModelMetric,
  type RankedModel,
} from '@/features/dashboard/model-usage';
import { formatCompact, formatCost, formatInteger, plural } from '@/lib/format';
import { loadPreference, savePreference } from '@/lib/storage';
import { findModel, useAppStore } from '@/state/app-store';
import { Button } from '@/ui/button';
import { Segmented } from '@/ui/tabs';

interface ModelCardProps {
  models: readonly ModelUsage[];
}

/** Au-delà, la liste est repliée : les premiers rangs disent l'essentiel. */
const COLLAPSED_ROWS = 6;
const METRIC_PREFERENCE = 'dashboard.models.metric';

/** « max, high, défaut » ; rien quand seul le réglage par défaut du modèle a servi. */
function variantNames(model: RankedModel): string | null {
  if (model.variants.every((usage) => usage.variant === null)) return null;
  return model.variants.map((usage) => usage.variant ?? 'défaut').join(', ');
}

/**
 * Carte « Modèles » : les modèles classés selon la mesure choisie, chacun avec une barre
 * proportionnelle à celle du premier.
 */
export function ModelCard({ models }: ModelCardProps) {
  const tableID = useId();
  const catalog = useAppStore((state) => state.catalog.models);
  const [metric, setMetric] = useState<ModelMetric>(() => loadPreference(METRIC_PREFERENCE, 'steps', isModelMetric));
  const [expanded, setExpanded] = useState(false);

  const ranked = useMemo(() => rankModels(groupModels(models), metric), [models, metric]);
  // Replier pour ne cacher qu'une ligne coûterait plus de place (le bouton) qu'il n'en libère.
  const collapsible = ranked.length > COLLAPSED_ROWS + 1;
  const shown = collapsible && !expanded ? ranked.slice(0, COLLAPSED_ROWS) : ranked;

  const chooseMetric = (next: ModelMetric): void => {
    setMetric(next);
    savePreference(METRIC_PREFERENCE, next);
  };
  const sorted = (column: ModelMetric): 'descending' | undefined => (column === metric ? 'descending' : undefined);

  return (
    <DashboardCard
      title="Modèles"
      meta={ranked.length > 0 ? plural(ranked.length, 'modèle') : undefined}
      actions={
        ranked.length > 1 ? (
          <Segmented
            options={MODEL_METRICS}
            value={metric}
            onChange={chooseMetric}
            label="Classer les modèles par"
            size="sm"
          />
        ) : undefined
      }
    >
      {ranked.length === 0 ? (
        <p className="dash-none">Aucun modèle utilisé sur la période</p>
      ) : (
        <>
          <table id={tableID} className="dash-table dash-models">
            <thead>
              <tr>
                <th scope="col">Modèle</th>
                <th scope="col" className="dash-col-num" aria-sort={sorted('steps')}>
                  Étapes
                </th>
                <th scope="col" className="dash-col-num" aria-sort={sorted('tokens')}>
                  Jetons
                </th>
                <th scope="col" className="dash-col-num" aria-sort={sorted('cost')}>
                  Coût
                </th>
              </tr>
            </thead>
            <tbody>
              {shown.map((model) => {
                const name = findModel(catalog, model.model)?.name ?? model.model.id;
                const variants = variantNames(model);
                const reference = variants ? `${model.model.providerID} · ${variants}` : model.model.providerID;
                return (
                  <Fragment key={model.key}>
                    <tr>
                      <th scope="row">
                        <span className="dash-model-name truncate" title={name}>
                          {name}
                        </span>
                        <span className="dash-model-ref truncate" title={`${model.key}${variants ? ` · ${variants}` : ''}`}>
                          {reference}
                        </span>
                      </th>
                      <td className="dash-col-num num" data-zero={model.steps === 0 || undefined}>
                        {formatInteger(model.steps)}
                      </td>
                      <td
                        className="dash-col-num num"
                        data-zero={model.tokens === 0 || undefined}
                        title={plural(model.tokens, 'jeton')}
                      >
                        {formatCompact(model.tokens)}
                      </td>
                      <td className="dash-col-num num" data-zero={model.cost === 0 || undefined}>
                        {formatCost(model.cost)}
                      </td>
                    </tr>
                    {/* La barre redit en image la colonne triée : elle est cachée aux lecteurs d'écran. */}
                    <tr className="dash-bar-row" aria-hidden="true">
                      <td colSpan={4}>
                        <span className="dash-bar">
                          {model.ratio > 0 ? (
                            <span className="dash-bar-fill" style={{ width: `${model.ratio * 100}%` }} />
                          ) : null}
                        </span>
                      </td>
                    </tr>
                  </Fragment>
                );
              })}
            </tbody>
          </table>

          {collapsible ? (
            <div className="dash-more">
              <Button
                variant="ghost"
                size="sm"
                icon={expanded ? <ChevronUp /> : <ChevronDown />}
                aria-expanded={expanded}
                aria-controls={tableID}
                onClick={() => setExpanded((value) => !value)}
              >
                {expanded ? 'Réduire la liste' : `Afficher les ${formatInteger(ranked.length - shown.length)} autres`}
              </Button>
            </div>
          ) : null}
        </>
      )}
    </DashboardCard>
  );
}
