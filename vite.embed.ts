import { defineConfig } from 'vite';

// `npm run build:embed` → dist/embed/studio-runtime.js (window.StudioRuntime), the player other apps vendor
export default defineConfig({
  publicDir: false,
  build: {
    emptyOutDir: true,
    lib: { entry: 'src/embed/entry.ts', fileName: () => 'studio-runtime.js', formats: ['iife'], name: 'StudioRuntime' },
    minify: true,
    outDir: 'dist/embed',
    target: 'es2022',
  },
});
