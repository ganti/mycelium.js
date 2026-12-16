import { readFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';

let failed = false;
for (const [file, limit] of [
  ['dist/mycelium.js', 102400],
  ['dist/audio.js', 15360],
]) {
  const size = gzipSync(readFileSync(file)).length;
  console.log(`${file}: ${size} bytes gzipped (limit ${limit})`);
  if (size > limit) failed = true;
}
if (failed) process.exit(1);
