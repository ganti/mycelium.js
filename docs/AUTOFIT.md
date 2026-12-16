# DAW auto-fit

The DAW fits its triggers to each track: which instrument drives each output, and how. The goal is music you can see in the mycelium without everything moving at once.

## When it runs

- Picking a demo track or "Open file…" in the DAW fits once the analysis is ready.
- A link that carries a setup (`daw.dev` in the hash) is never refitted. A link that names only a track is fitted.
- The fit lands in the link like a knob change. After that the knobs are yours until the next pick.

## What it does

1. **Energy** *e* (0–1) per track, from onsets per minute and BPM. Calm tracks reach less far and peak less often.
2. **CVs** (swell, glow, flow, hue, cluster, in table order): for each allowed instrument, the fit finds rise/fall and the instrument's Lo/Hi so the output rests, peaks and crosses its middle about as often as the table asks. The best instrument wins. One instrument carries one CV. An instrument too flat for the output leaves it unconnected.
3. **Activity** *α* (0–1): moves every rest share, peak share and gate rate together. The fit searches *α* until the mean number of CVs away from rest lands in `busy`.
4. **Gates** (burst, pulse, flash): beats get an `every` from `bars`; onsets and curves get a threshold for the rate. A threshold stuck at 0 or at the top counts as a miss. If a gate misses after the link rounds its knobs, its runner-up takes over.

## The table

Everything tunable is in `src/playground/daw/characters.ts`. Ranges are `[a, b]`: *e* or *α* picks the point inside.

| Field | Meaning | Picked by |
|---|---|---|
| `sources` | instruments the output may use, best first | |
| `out` | how far the output reaches, `[calm, busy]` | *e* |
| `perMin` | CV: peaks per minute. Gate: hits per minute | CV: *e*, gate: *α* |
| `rest`, `peak` | share of time at the low and high end | *α* |
| `rise`, `fall` | seconds, `[slow, quick]` | fitted to `perMin` |
| `min` | least movement an instrument needs to be used | |
| `avoid` | CVs this one must not move in step with | |
| `bars`, `offset` | beats only: bars between hits, where in the bar | |
| `gap` | gate: seconds between hits, `[at α 0, at α 1]` | *α* |
| `busy` | how many CVs move at once | |
| `energy` | onsets/min and BPM mapped to *e* 0 and 1 | |

A gate fires at most 60/gap times a minute, so `perMin` must stay below that.

## Tuning

1. `npm run dev` (it opens the playground at `/`), pick a track. The console shows the fit: per output the instrument, target, measured and ✗ for a miss, then `{ energy, activity, busy }`.
2. Watch it with the music. Write down what is off: per output, per track, in plain words ("cluster never happens", "hue too fast on Luss").
3. Change the table, then check every demo track (below) so one fix does not break another track. Reload to refit.

Turning knobs by hand until a track looks right, then keeping that link, is the clearest target: it shows where the fit was off.

## Checking all tracks

Decode the tracks once, then run the skipped-by-default check:

```bash
ffmpeg -i track.mp3 -f f32le -ac 1 -ar 44100 track.f32
PCM=<folder with .f32 files> npx vitest run src/playground/daw/fit.tracks.test.ts
```

It prints the fit for each track and how long it took. The decoded files stay outside the repo.

The budget tests in `src/playground/daw/fit.test.ts` use their own table. Other tests there start from `CHARACTERS`, so a big retune can need a test update; run `npx vitest run src/playground/daw/fit.test.ts` after each change.
