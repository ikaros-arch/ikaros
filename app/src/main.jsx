import React from 'react';
import ReactDOM from 'react-dom/client';
import { ReactKeycloakProvider } from '@react-keycloak/web';
import './assets/css/w3.css';
import './assets/css/fontRaleway.css';
import './assets/css/font-awesome.min.css';
import '@fontsource/roboto/300.css';
import '@fontsource/roboto/400.css';
import '@fontsource/roboto/500.css';
import '@fontsource/roboto/700.css';
import '@fontsource/ubuntu/300.css';
import '@fontsource/ubuntu/400.css';
import '@fontsource/ubuntu/500.css';
import '@fontsource/ubuntu/700.css';
import './assets/css/main.css';
import "leaflet/dist/leaflet.css";
import "@geoman-io/leaflet-geoman-free/dist/leaflet-geoman.css";
import 'leaflet.locatecontrol/dist/L.Control.Locate.min.css'
import keycloak from './services/keycloak';
import { isNativeApp } from './helpers/platform';
import { keycloakInitOptions } from './helpers/keycloakInit';
import { resolveBoot, whenStoreHydrated } from './offline/boot';
import { createOfflineKeycloak } from './offline/offlineKeycloak';
import { pinOffline } from './offline/connectivity';
import { ensureMediaIndex } from './offline/offlineStore';
import { clearLastSession } from './offline/lastSession';
import { loadStoredTokens, storeTokens, clearStoredTokens } from './offline/authStore';
import { CircularLoading } from './components/layout/Loading';
import OfflineUnavailable from './components/OfflineUnavailable';
import App from "./App";

const initOptions = keycloakInitOptions({
  anonAccess: import.meta.env.VITE_ANONYMOUS_ACCESS === 'true',
  dev: import.meta.env.DEV,
  native: isNativeApp(),
});
// console.log("Keycloak init options:", initOptions);

const root = ReactDOM.createRoot(document.getElementById('root'));

const renderApp = (authClient, options) => root.render(
  <ReactKeycloakProvider
    authClient={authClient}
    initOptions={options}
    // Keep every new set of tokens (sign-in, each refresh) for the next
    // launch — native only, and never the offline stand-in's (it has none).
    onTokens={(tokens) => { if (isNativeApp() && !authClient.offlineSession) storeTokens(tokens); }}
    // The provider swallows init failures and just never becomes initialized.
    // Capacitor's console bridge JSON-serializes Error objects to {}, so log the message.
    onEvent={(event, error) => { if (error) console.error(`Keycloak ${event}:`, error?.message ?? error, error); }}
  > 
    <React.StrictMode>
      <App />
    </React.StrictMode>
  </ReactKeycloakProvider>  
);

async function start() {
  // The native app first asks whether the server is reachable: Keycloak's
  // init() redirects to its login URL, which on a dead network leaves the
  // page on its spinner for good. The browser skips all of this.
  root.render(<CircularLoading />);
  const { mode, session } = await resolveBoot();

  if (mode === 'offline-unavailable') {
    root.render(<OfflineUnavailable />);
    return;
  }

  if (mode === 'offline-session') {
    await whenStoreHydrated(); // hydration would otherwise overwrite the read-only lock
    await ensureMediaIndex(); // so cached thumbnails resolve on the first render, not the second
    pinOffline();
    const offlineKeycloak = createOfflineKeycloak(session, {
      onSignIn: () => window.location.reload(),
      // Offline, the stored sign-in cannot be revoked at Keycloak; forgetting
      // it here still hands the iPad over (it lapses at the offline idle limit).
      onSignOut: async () => {
        clearLastSession(window.localStorage);
        await clearStoredTokens();
        window.location.reload();
      },
    });
    renderApp(offlineKeycloak, {});
    return;
  }

  // Signed in before on this device: start with the kept tokens, which
  // keycloak-js refreshes at once — no login page, unless they have expired
  // or been revoked, when it falls back to the login page as usual.
  const stored = isNativeApp() ? await loadStoredTokens() : null;
  renderApp(keycloak, stored ? { ...initOptions, ...stored } : initOptions);
}

start();
