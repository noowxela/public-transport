import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { viteStaticCopy } from 'vite-plugin-static-copy';

// GitHub Pages serves the site from /public-transport/; override with BASE=/ for other hosts.
const base = process.env.BASE ?? '/public-transport/';
const cesiumSource = 'node_modules/cesium/Build/Cesium';
const cesiumBaseUrl = 'cesium';

export default defineConfig({
  base,
  define: {
    CESIUM_BASE_URL: JSON.stringify(base + cesiumBaseUrl),
  },
  plugins: [
    react(),
    viteStaticCopy({
      targets: [
        { src: cesiumSource + '/ThirdParty', dest: cesiumBaseUrl, rename: { stripBase: 4 } },
        { src: cesiumSource + '/Workers', dest: cesiumBaseUrl, rename: { stripBase: 4 } },
        { src: cesiumSource + '/Assets', dest: cesiumBaseUrl, rename: { stripBase: 4 } },
        { src: cesiumSource + '/Widgets', dest: cesiumBaseUrl, rename: { stripBase: 4 } },
      ],
    }),
  ],
  build: { chunkSizeWarningLimit: 6000 },
});
