import { defineConfig } from 'vite';

export default defineConfig({
  build: {
    lib: {
      entry: 'src/index.ts',
      name: 'Mycelium',
      formats: ['iife'],
      fileName: () => 'mycelium.iife.js',
    },
    outDir: 'dist',
    emptyOutDir: false,
  },
});
