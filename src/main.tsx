import '@fontsource-variable/bricolage-grotesque/opsz.css';
import '@fontsource-variable/jetbrains-mono/wght.css';
import '@fontsource-variable/pixelify-sans/wght.css';
import '@/styles/tokens.css';
import '@/styles/base.css';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from '@/app';
import '@/styles/workspace.css';

// Import dynamique derrière la constante de build : absent du paquet de production.
if (import.meta.env.DEV) {
  void import('@/dev/dev-tools').then((module) => module.installDevTools());
}

const container = document.getElementById('root');
if (!container) throw new Error('Élément #root introuvable dans index.html.');

createRoot(container).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
