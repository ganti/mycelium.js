import { defineConfig } from 'vite';

export default defineConfig({
  root: 'src/playground',
  base: './',
  build: { outDir: '../../playground', emptyOutDir: true },
});
