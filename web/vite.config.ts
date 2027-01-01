import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

// Fixed names, one file each: embed.mjs inlines them into the Worker bundle. Three runs, see "build" in package.json:
// the panel (app.js, app.css), the public pages (public.js), then their styles (public.css, made from public.js).
const INPUT: Record<string, string> = { public: 'src/public.tsx', 'public-css': 'src/public.css' };

export default defineConfig(({ mode }) => ({
  plugins: [react(), tailwindcss()],
  build: {
    outDir: 'dist',
    emptyOutDir: !INPUT[mode],
    cssCodeSplit: mode === 'public-css',
    chunkSizeWarningLimit: 1000,
    rollupOptions: {
      input: INPUT[mode] ?? 'src/main.tsx',
      output: {
        entryFileNames: INPUT[mode] ? 'public.js' : 'app.js',
        assetFileNames: INPUT[mode] ? 'public[extname]' : 'app[extname]',
        codeSplitting: false,
      },
    },
  },
  server: {
    proxy: { '/api': 'http://localhost:8787' },
  },
}));
