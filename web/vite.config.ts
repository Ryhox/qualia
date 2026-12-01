import { defineConfig } from 'vite';
import { devProgress } from './devProgress.ts';

// Pure static build -> deployable to Vercel as-is (set the project root to /web).
export default defineConfig({
  base: './',
  plugins: [devProgress()],
  server: { port: 5173, strictPort: false },
  build: {
    target: 'es2022',
    chunkSizeWarningLimit: 1500,
    rollupOptions: { input: ['index.html', 'speedtest.html', 'progress.html'] },
  },
});
