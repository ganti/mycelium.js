import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { it } from 'vitest';
import { analyze } from '../../src/audio/index';
// biome reads a bare autofit() call as a focused test
import { fit as autofit } from './fit';

// PCM: a folder of mono f32le at 44100 Hz (ffmpeg -i x.mp3 -f f32le -ac 1 -ar 44100 x.f32)
const dir = process.env.PCM;

it.skipIf(!dir)('fits the demo tracks', { timeout: 600_000 }, () => {
  for (const f of readdirSync(dir as string).filter((x) =>
    x.endsWith('.f32'),
  )) {
    const b = readFileSync(join(dir as string, f));
    const pcm = new Float32Array(b.buffer, b.byteOffset, b.byteLength / 4);
    const a = analyze(pcm, 44100);
    const t0 = performance.now();
    const { report, track } = autofit(a);
    const ms = Math.round(performance.now() - t0);
    console.log(
      `${f}  ${(a.duration / 60).toFixed(1)} min  e ${track.energy.toFixed(2)}  α ${track.activity.toFixed(2)}  busy ${track.busy.toFixed(2)}  ${ms} ms`,
    );
    for (const r of report)
      console.log(
        `  ${r.ok ? 'ok' : '✗ '} ${r.output.padEnd(7)} ${(r.source ?? '-').padEnd(7)} ${r.knobs.padEnd(40)} target ${r.target.padEnd(38)} measured ${r.measured.padEnd(30)} score ${r.score.toFixed(2)} runner-up ${r.runnerUp ?? '-'} ${r.runnerUpScore.toFixed(2)}`,
      );
  }
});
