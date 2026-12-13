import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';



export default defineConfig({
  base: './',
  plugins: [react()],
  resolve: { dedupe: ['react', 'react-dom'] },
  optimizeDeps: { include: ['react', 'react-dom', 'react-dom/client', 'motion/react', 'motion/react-m', '@lobehub/ui'] },
  server: { host: '0.0.0.0', port: 5173 },
  test: { environment: 'node', include: ['tests/**/*.test.ts'] },
} as never);
