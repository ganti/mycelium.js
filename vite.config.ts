import { defineConfig } from 'vite';

export default defineConfig({
  build: {
    lib: {
      entry: { mycelium: 'src/index.ts', audio: 'src/audio/index.ts' },
      formats: ['es'],
      fileName: (_, name) => `${name}.js`,
    },
    outDir: 'dist',
    emptyOutDir: true,
  },
});
