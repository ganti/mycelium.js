import { defineConfig } from 'vitest/config';

export default defineConfig({
  build: {
    lib: {
      entry: { mycelium: 'src/index.ts', audio: 'src/audio/index.ts' },
      formats: ['es'],
      fileName: (_, name) => `${name}.js`,
    },
    outDir: 'dist',
    emptyOutDir: true,
    rolldownOptions: { output: { minify: true } },
  },
  // the sim tests run seconds of simulation; the limit only catches a hang, so a busy machine or CI runner must not trip it
  test: { testTimeout: 180_000, hookTimeout: 180_000 },
});
