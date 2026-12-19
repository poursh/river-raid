import { defineConfig } from 'vite';
import { viteSingleFile } from 'vite-plugin-singlefile';

// The demo builds to one self-contained HTML file (JS inlined) so the zipped
// bundle opens straight from disk as well as from any static host.
export default defineConfig({
  base: './',
  plugins: [viteSingleFile()],
  build: {
    target: 'es2020',
    chunkSizeWarningLimit: 4000,
    assetsInlineLimit: 100_000_000,
    cssCodeSplit: false,
  },
  server: { port: 5173, strictPort: false },
  preview: { port: 4173 },
});
