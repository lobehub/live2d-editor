import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

// `npm run build:package` → dist-pkg/index.js (ES module); types come from tsconfig.package.json
export default defineConfig({
  plugins: [react()],
  publicDir: false,
  build: {
    emptyOutDir: false,
    lib: { entry: 'src/index.ts', fileName: () => 'index.js', formats: ['es'] },
    minify: false,
    outDir: 'dist-pkg',
    rollupOptions: {
      external: (id) => /^(react|react-dom|react\/jsx-runtime|@lobehub\/ui|@lobehub\/icons|@lobehub\/fluent-emoji|lucide-react|motion|superjson|fflate)(\/|$)/.test(id),
    },
    target: 'es2022',
  },
});
