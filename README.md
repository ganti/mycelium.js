# mycelium.js

[![Check](https://github.com/ganti/mycelium.js/actions/workflows/check.yml/badge.svg)](https://github.com/ganti/mycelium.js/actions/workflows/check.yml)

[![DeployPlayground](https://github.com/ganti/mycelium.js/actions/workflows/DeployPlayground.yml/badge.svg)](https://github.com/ganti/mycelium.js/actions/workflows/DeployPlayground.yml)
[![Publish](https://github.com/ganti/mycelium.js/actions/workflows/publish.yml/badge.svg)](https://github.com/ganti/mycelium.js/actions/workflows/publish.yml)

A living mycelium for your canvas. Red hyphae grow from a single point, branch and fuse, while glowing nuclei stream through them in pulses. One seed, one mycelium: the same number always grows the same network.

<!-- Hero image, linked to the playground once it is online:
[![mycelium.js](docs/hero.png)](https://ganti.github.io/mycelium.js/)
-->

**[Playground](https://ganti.github.io/mycelium.js/)**: grow your own, play it to your music, and keep every setting in the link.

- **No dependencies.** Drop it into any `div`, as an ES module or with a script tag.
- **Playable.** `burst()` and `modulate()` take beats, audio levels or anything else you feed them.
- **Music-ready.** `audio.js` analyses a track and plays the mycelium along with it.
- **Polite.** Pauses off screen, stays still with `prefers-reduced-motion`.

## Install

No install needed: load it from the playground's site. The npm package is not published yet.

```js
import { createMycelium } from 'https://ganti.github.io/mycelium.js/mycelium.js';
```

## Usage

Give it a container with a size; it fills it.

```html
<div id="hero" style="height: 100vh"></div>
```

### Standalone

```js
import { createMycelium } from 'https://ganti.github.io/mycelium.js/mycelium.js';

createMycelium(document.getElementById('hero'), {
  seed: Math.random() * 2 ** 32, // a new mycelium on every reload; a fixed number keeps one
  from: [0, 1], // start bottom-left
  to: [1, 0.5], // grow toward the right edge
});
```

In a plain HTML page, use a module script:

```html
<script type="module">
  import { createMycelium } from 'https://ganti.github.io/mycelium.js/mycelium.js';
  createMycelium(document.getElementById('hero'));
</script>
```

The API is not stable yet, and the site always serves the latest version. To keep one, copy `mycelium.js` (and `audio.js`) to your own server.

### With music

1. Upload your song to the playground and tune the mycelium to it.
2. Copy the embed code. It carries every setting.
3. Host the MP3 on your server (same-origin or served with CORS) and replace `YOUR-SONG.mp3` in the one line that points to it, the `<audio>` inside the mycelium's `<div>`:

```html
<div id="mycelium" style="width:100%;height:100vh">
  <audio src="YOUR-SONG.mp3"></audio>
</div>
```

The embed code uses `attachMusic(m, audio, config, { autoplay })` from `audio.js` on the playground's site, which analyses the track and follows `audio.currentTime`. With `autoplay` (the default) the music starts at once, or on the visitor's first click or key press if the browser blocks that. With `autoplay: false` your site calls `audio.play()` and `pause()`. If the source is still `YOUR-SONG.mp3`, a message on the mycelium says no song is set. It returns a handle: `ready` rejects if the track fails to load (the mycelium keeps running), and `detach()` stops the music. Setting `audio.src` re-analyses.

## Options

All options are optional. Live options can change while it runs, with `set()`; the others take effect on `regrow()`.

| Option                                     | Default                         | Live           | What it does                                                                                                                                                                                                                                           |
| ------------------------------------------ | ------------------------------- | -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `seed`                                     | random                          | via `regrow()` | Which mycelium grows. The same seed always grows the same one.                                                                                                                                                                                         |
| `from`                                     | `[0.5, 1]`                      | no             | Where it starts, as `[x, y]` across the container: `[0, 0]` is the top left, `[1, 1]` the bottom right. Not used when `grows` is `'inward'`.                                                                                                           |
| `to`                                       | `[0.5, 0]`, inward `[0.5, 0.5]` | no             | Where it grows to. It stops once it gets that far. Inward, it is the point the tips grow toward. Not used when growth is radial.                                                                                                                       |
| `spread`                                   | `0.35`                          | no             | How wide it fans out, from narrow (0) to every direction (1).                                                                                                                                                                                          |
| `grows`                                    | by `spread`                     | no             | `'toward'`, `'radial'` or `'inward'`. Inward: the tips start at random spots on the edge and grow toward `to`; near it they join a neighbour (or, with `fusion` 0, stop short of it). `from` is not used. `spread: 1` is radial, also with `'toward'`. |
| `targets`                                  | `'one'`                         | no             | Inward only: `'one'` aims every tip at `to`, `'random'` gives each starting tip its own random target.                                                                                                                                                 |
| `tips`                                     | `3`                             | no             | How many hyphae start growing, 1 to 12.                                                                                                                                                                                                                |
| `growth`                                   | `0.5`                           | yes            | How fast it grows, from slow (0) to fast (1).                                                                                                                                                                                                          |
| `branching`                                | `0.35`                          | yes            | How much it branches, from no side branches (0) to many (1).                                                                                                                                                                                           |
| `tipSpeed`, `branchSpacing`, `branchAngle` | from `growth` / `branching`     | yes            | Fine control instead of `growth` and `branching`: pixels per second, pixels between branches, branch angle (30° to 90°).                                                                                                                               |
| `fusion`                                   | `0.5`                           | yes            | How often hyphae that meet join instead of crossing, from never (0) to always (1).                                                                                                                                                                     |
| `density`                                  | `0.5`                           | yes            | How many nuclei stream through, from hardly any (0) to crowded (1).                                                                                                                                                                                    |
| `renewal`                                  | `0`                             | yes            | How fast old side branches fade away and grow back, from never (0) to fast (1).                                                                                                                                                                        |
| `fps`                                      | `30`                            | yes            | Frames drawn per second, 10 to 60. Fewer save battery; the motion keeps its speed.                                                                                                                                                                     |
| `drift`                                    | `true`                          | yes            | Lets the look wander slowly on its own (see [Modulation](#modulation)). `false` keeps it steady.                                                                                                                                                       |
| `autoBursts`                               | `false`                         | yes            | Fires a burst now and then on its own, about every 7 seconds.                                                                                                                                                                                          |
| `theme`                                    | `'cyan'`                        | yes            | Nucleus color, `'cyan'` or `'green'`.                                                                                                                                                                                                                  |
| `colors`                                   | from `theme`                    | yes            | Your own colors, see [Your own theme](#your-own-theme).                                                                                                                                                                                                |
| `ground`                                   | `'glow'`                        | yes            | How 2–4 background colors move: `'glow'`, a wide drifting light; `'lamp'`, a light pool over grime; `'trails'`, dark root paths.                                                                                                                       |
| `groundMotion`                             | `5`                             | yes            | How fast the ground drifts, 0 (still) to 20.                                                                                                                                                                                                           |
| `scale`                                    | `1`                             | no             | Size of everything (hyphae, nuclei, spacing, speed), from a quarter (0.25) to four times (4).                                                                                                                                                          |
| `zoom`                                     | `1`                             | yes            | Zooms into the network, 1 to 8 times, and keeps it sharp.                                                                                                                                                                                              |
| `focus`                                    | `[0.5, 0.5]`                    | yes            | The point to zoom into, as `[x, y]` like `from`.                                                                                                                                                                                                       |

## Your own theme

Pass `colors` with any CSS colors. Leave one out and it keeps the theme's color.

```js
createMycelium(document.getElementById('hero'), {
  colors: {
    hypha: '#c2410c', // the tubes
    border: '#000000', // the dark edge their walls fade into
    tip: '#ff7a1a', // the growing tips
    nucleus: '#ffe0b0', // the nuclei streaming through
    glow: '#ffb04a', // where hyphae fuse
    background: ['#0a0605', '#2a1410', '#3f1f14'], // behind it all
  },
});
```

`background` is a list of 1 to 4 colors. One color is a plain background; `['transparent']` lets your page show through, which suits dark pages: the glow adds light and fades out on light ones. Two to four colors, deepest first, make a ground that drifts slowly behind the network (see `ground`). The other colors should be opaque.

## API

`createMycelium(container, options?)` returns:

- `burst(strength?)`: a wave from the start point that sends the nuclei rushing outward in a bright packet. Strength from 0 to 1, default 0.5.
- `modulate(values)`: drives the look, see [Modulation](#modulation).
- `modulation`: the current values of everything `modulate()` drives.
- `set(options)`: changes live options without regrowing. New `colors` replace the earlier ones.
- `regrow(seed?)`: starts over, with the same seed if you leave it out.
- `pause()`, `resume()`, `destroy()`.
- `seed`: the seed in use.
- `stats`: frame timings, the frame rate (`fps`) and counts (`nuclei`, `tips`); `done` turns true once the network has fully grown.

## Modulation

`modulate(values)` changes the look while it runs, for example from audio levels. It takes any of these keys. CVs hold their value until you change it; gates fire once.

| Key           | Kind | From 0 to 1                                                                           | At rest              |
| ------------- | ---- | ------------------------------------------------------------------------------------- | -------------------- |
| `flow`        | CV   | Nucleus speed, from a third of normal to double                                       | 0.5, normal speed    |
| `glow`        | CV   | Nucleus glow, from normal to full                                                     | 0                    |
| `hue`         | CV   | Shifts the nuclei, tips and glows from −40° to +40°                                   | 0.5, no shift        |
| `swell`       | CV   | Nucleus size, from normal to half again as big                                        | 0                    |
| `cluster`     | CV   | Nuclei from evenly spread to bunched together                                         | 0.5                  |
| `density`     | CV   | Number of nuclei, from hardly any to crowded; drift only lowers it, by up to 0.2      | the `density` option |
| `burst`       | gate | Fires a burst; the value sets its strength                                            |                      |
| `pulse`       | gate | Cluster jumps to 0.6, swell to 0.2, and both ease back over 1.5 s, like a breath      |                      |
| `pulseBranch` | gate | The nuclei in a random fifth to third of the branches glow and swell briefly          |                      |
| `flash`       | gate | A random fifth to third of the junctions (fusions, branch points, crossings) light up |                      |

```js
m.modulate({ flow: 0.7, glow: bass, burst: kick ? 1 : 0 });
m.modulate({ flow: null }); // flow goes back to drifting
```

- A number from 0 to 1 holds a CV there; `null` hands it back to the drift. `modulate(null)` hands back all of them. Changes ease in.
- Each call with a gate above 0 fires it once, at that strength.
- Calling it every frame is fine: it allocates nothing.

## Development

Needs Git and Node.js 22 or newer.

```bash
git clone https://github.com/ganti/mycelium.js.git
cd mycelium.js
npm install
npm run dev            # playground at http://localhost:5173/
npm run build:playground  # the playground site into playground/
npm test
npm run check          # format + lint + type checks
npm run fix            # auto-fix formatting and lint
npm run build
npm run check:size     # gzip budget (needs a build)
npm run check:package  # publint + are-the-types-wrong (needs a build)
```

`npm run dev` runs the playground locally: Simple, Advanced and Expert tabs with help on every setting, color themes, zoom on the picture, and the music DAW (press D). Every setting lives in the URL, so a copied link shows the same mycelium. It is not part of the npm package.

## License

MIT
