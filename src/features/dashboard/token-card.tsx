import type { TokenUsage } from '@/api/types';
import { DashboardCard } from '@/features/dashboard/dashboard-card';
import { formatShare } from '@/features/dashboard/dashboard-format';
import { cacheUsage, tokenBreakdown, type TokenSegment } from '@/features/dashboard/token-shares';
import { formatCompact, plural } from '@/lib/format';

interface TokenCardProps {
  tokens: TokenUsage;
}

/** Une part réelle qui s'arrondit à zéro ne s'écrit pas « 0 % ». */
function percentLabel(segment: TokenSegment): string {
  return segment.tokens > 0 && segment.percent === 0 ? '<\u00a01\u00a0%' : `${segment.percent}\u00a0%`;
}

/**
 * Carte « Jetons » : la barre empilée répartit les jetons comptés par l'app (entrée,
 * sortie, réflexion, écriture du cache) ; les lectures de cache, d'un autre ordre de
 * grandeur, ont leur propre jauge dessous (voir `token-shares.ts`).
 */
export function TokenCard({ tokens }: TokenCardProps) {
  const { total, segments } = tokenBreakdown(tokens);
  const cache = cacheUsage(tokens);
  const filled = segments.filter((segment) => segment.tokens > 0);
  const summary = segments.map((segment) => `${segment.label} ${percentLabel(segment)}`).join(', ');

  return (
    <DashboardCard title="Jetons" meta={total > 0 ? `${formatCompact(total)} hors cache relu` : undefined}>
      <div className="dash-card-body">
        <div className="dash-stack" role="img" aria-label={total > 0 ? `Répartition : ${summary}` : 'Aucun jeton'}>
          {filled.map((segment) => (
            <span
              key={segment.kind}
              className="dash-stack-part"
              data-kind={segment.kind}
              style={{ flexGrow: segment.tokens }}
            />
          ))}
        </div>

        <ul className="dash-tokens">
          {segments.map((segment) => (
            <li key={segment.kind} className="dash-token">
              <span className="dash-token-name">
                <span className="dash-swatch" data-kind={segment.kind} aria-hidden="true" />
                {segment.label}
              </span>
              <span className="dash-token-value num" title={plural(segment.tokens, 'jeton')}>
                {formatCompact(segment.tokens)}
              </span>
              <span className="dash-token-share num">{percentLabel(segment)}</span>
            </li>
          ))}
        </ul>

        <div className="dash-cache">
          <span className="label">Cache relu</span>
          {cache.read > 0 && cache.share !== null ? (
            <>
              <span className="dash-cache-value num" title={plural(cache.read, 'jeton')}>
                {formatCompact(cache.read)}
              </span>
              <span
                className="dash-meter"
                role="meter"
                aria-label="Part du contexte relue depuis le cache"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={Math.round(cache.share * 100)}
                aria-valuetext={`${formatShare(cache.share)} du contexte`}
              >
                <span className="dash-meter-fill" style={{ width: `${cache.share * 100}%` }} />
              </span>
              <span className="dash-cache-note">
                <strong className="num">{formatShare(cache.share)}</strong> du contexte envoyé aux modèles, relu au lieu
                d’être retraité
              </span>
            </>
          ) : (
            <span className="dash-cache-note">Aucune lecture de cache sur la période</span>
          )}
        </div>
      </div>
    </DashboardCard>
  );
}
