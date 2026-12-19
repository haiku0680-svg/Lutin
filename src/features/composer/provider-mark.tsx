import { cx } from '@/lib/cx';
import '@/features/composer/provider-mark.css';

const PROVIDER_MARKS: Record<string, { mark: string; label: string }> = {
  anthropic: { mark: 'A', label: 'Anthropic' },
  antigravity: { mark: 'AG', label: 'Google Antigravity' },
  cerebras: { mark: 'C', label: 'Cerebras' },
  cohere: { mark: 'C', label: 'Cohere' },
  deepseek: { mark: 'D', label: 'DeepSeek' },
  google: { mark: 'G', label: 'Google' },
  groq: { mark: 'G', label: 'Groq' },
  meta: { mark: '∞', label: 'Meta' },
  microsoft: { mark: '⊞', label: 'Microsoft' },
  mistral: { mark: 'M', label: 'Mistral' },
  openai: { mark: '✳', label: 'OpenAI' },
  openrouter: { mark: '◇', label: 'OpenRouter' },
  perplexity: { mark: 'P', label: 'Perplexity' },
  qwen: { mark: 'Q', label: 'Qwen' },
  xai: { mark: '𝕏', label: 'xAI' },
};

interface ProviderMarkProps {
  providerID: string;
  providerName?: string;
  small?: boolean;
  className?: string;
}

/** Local provider monogram; avoids remote logo requests and remains theme aware. */
export function ProviderMark({ providerID, providerName, small = false, className }: ProviderMarkProps) {
  const key = providerID.toLowerCase().split(/[-_.]/, 1)[0] ?? '';
  const provider = PROVIDER_MARKS[key];
  const mark = provider?.mark ?? providerName?.trim().charAt(0).toUpperCase() ?? providerID.charAt(0).toUpperCase() ?? '?';
  return (
    <span
      className={cx('provider-mark', className)}
      data-provider={key || 'other'}
      data-small={small || undefined}
      aria-hidden="true"
      title={provider?.label ?? providerName ?? providerID}
    >
      {mark || '?'}
    </span>
  );
}
