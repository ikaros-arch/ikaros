import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import cesium from 'vite-plugin-cesium';
import dotenv from 'dotenv';

// Load environment variables from .env file
dotenv.config();

export default defineConfig({
  plugins: [react(), cesium()],
  test: {
    globals: true,
    environment: 'happy-dom',
    setupFiles: ['./tests/setup.js'],
    env: {
      // Provide test values for environment variables
      VITE_MODULES: '["test"]',
      VITE_DOMAIN: 'test-domain.com',
      VITE_DB_API: 'http://test-api',
      VITE_ONLINE: 'true',
      VITE_TITLE: 'Test App',
      // Pinned empty, not just omitted: wsSource.js reads this directly via
      // import.meta.env at call time, so an unpinned var falls through to
      // whatever the real app/.env happens to have (dotenv.config() above
      // loads it unconditionally) — tests must not depend on a developer's
      // local .env. Found 2026-10-02 when VITE_GPS_WS_URL was added to
      // app/.env for the bundled-build work and silently broke wsSource's
      // "unconfigured" tests.
      VITE_GPS_WS_URL: '',
      // Same reason: a deployment's real IIIF override must not reach the tests.
      VITE_IIIF_URL: '',
      // A real contact in a local .env must not reach the tests either (#117).
      VITE_ACCESS_CONTACT_NAME: '',
      VITE_ACCESS_CONTACT_EMAIL: '',
      VITE_KC_URL: 'http://test-keycloak',
      VITE_KC_REALM: 'test-realm',
      VITE_KC_CLIENT: 'test-client',
      VITE_KC_ROLE_CLIENT: 'ikaros',
      VITE_ANONYMOUS_ACCESS: 'false',
    }
  },
  resolve: {
    alias: {
      '@': '/src',
      'assets': '/src/assets',
      'components': '/src/components',
      'helpers': '/src/helpers',
      'hooks': '/src/hooks',
      'pages': '/src/pages',
      'services': '/src/services',
      'stores': '/src/stores',
      'utils': '/src/utils',
    },
    extensions: ['.js', '.jsx', '.ts'],
  },
  server: {
    port: 3000,
    host: true,
    hmr: {
      host: process.env.VITE_DOMAIN,
      protocol: 'wss', // Use 'wss' for secure WebSocket connection if using HTTPS
      clientPort: 443,
    },
    allowedHosts: true,
    //allowedHosts: ['all'],
    proxy: {
      // Niimbot label-printing companion (the `niimprint` container, built from
      // the ikaros-niim repo). In production the app container's nginx serves it
      // at /niimprint/; the dev server has no nginx in front of it, so without
      // this the deep link (/niimprint/?png=...) falls through to the SPA and
      // renders its 404. Proxying the same path here keeps printing identical in
      // dev and prod, and — because Web Bluetooth's permission is origin-scoped
      // — keeps the companion same-origin with the dev app, as it is in prod.
      //
      // Default target is the container name, resolvable because ikaros-dev and
      // niimprint share the `ikaros-local` network. Outside Docker (a laptop
      // `npm start`), set NIIMPRINT_TARGET to wherever the companion is served,
      // or leave it — only /niimprint/ requests will fail.
      '/niimprint': {
        target: process.env.NIIMPRINT_TARGET || 'http://niimprint:80',
        changeOrigin: true,
        // Strip the prefix: the companion is served at its own root. The
        // pattern also matches the extensionless /niimprint, and the query
        // string (which carries the whole label) rides along untouched.
        rewrite: (path) => path.replace(/^\/niimprint\/?/, '/'),
      },
      // Raster tiles and files (#68). In production the app container's nginx
      // serves /rasters/ and checks the Keycloak token with storage-api before
      // passing the request to TiTiler or the COG file server. The dev server
      // has no nginx, so forward /rasters to a running app container's nginx
      // (the token goes along unchanged). Default is the container name, which
      // resolves when `ikaros-prod` shares the `ikaros-local` network; otherwise
      // set RASTERS_TARGET to a deployment that serves /rasters/.
      '/rasters': {
        target: process.env.RASTERS_TARGET || 'http://ikaros-prod:80',
        changeOrigin: true,
      },
    },
  },
});