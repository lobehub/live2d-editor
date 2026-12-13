import '@lobehub/ui/theme.css';
import '@lobehub/ui/global.css';
import '@lobehub/ui/style.css';

import { createRoot } from 'react-dom/client';

import { createLocalPlatform } from './platform/local.ts';
import { indexedDb } from './platform/localDb.ts';
import { lobehubPlatform, setPlatform } from './platform/index.ts';
import { App } from './ui/App.tsx';
import { ErrorBoundary } from './ui/ErrorBoundary.tsx';

// `VITE_PLATFORM=local npm run build` makes a standalone editor: no account, works are kept in this browser.
setPlatform(import.meta.env.VITE_PLATFORM === 'local' ? createLocalPlatform({ db: indexedDb() }) : lobehubPlatform);

createRoot(document.getElementById('root')!).render(
  <ErrorBoundary>
    <App />
  </ErrorBoundary>,
);
