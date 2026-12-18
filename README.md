# mycelium.js

[![Check](https://github.com/ganti/mycelium.js/actions/workflows/check.yml/badge.svg)](https://github.com/ganti/mycelium.js/actions/workflows/check.yml)

[![DeployPlayground](https://github.com/ganti/mycelium.js/actions/workflows/DeployPlayground.yml/badge.svg)](https://github.com/ganti/mycelium.js/actions/workflows/DeployPlayground.yml)
[![Publish](https://github.com/ganti/mycelium.js/actions/workflows/publish.yml/badge.svg)](https://github.com/ganti/mycelium.js/actions/workflows/publish.yml)

A living mycelium for your canvas. Red threads (hyphae) grow from a single point, branch and join, while glowing dots (nuclei) stream through them in pulses. One seed, one mycelium: the same number always grows the same network.

<!-- Hero image, linked to the playground once it is online:
[![mycelium.js](docs/hero.png)](https://ganti.github.io/mycelium.js/)
-->

**[Playground](https://ganti.github.io/mycelium.js/)**: grow your own, play it to your music, and keep every setting in the link.

- **No dependencies.** Drop it into any `div`, as an ES module or with a script tag.
- **Playable.** `burst()` and `modulate()` take beats, audio levels or anything else you feed them.
- **Music-ready.** `audio.js` analyses a track and plays the mycelium along with it.
- **Polite.** Pauses off screen, stays still with `prefers-reduced-motion`.

## Install

No install needed: load it from the playground's site, as the examples below do.

```js
import { createMycelium } from 'https://ganti.github.io/mycelium.js/mycelium.js';
```

Or from npm, for a bundler:

```sh
npm install mycelium
```

```js
import { createMycelium } from 'mycelium';
import { attachMusic } from 'mycelium/audio';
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
  import { createMycelium } from "https://ganti.github.io/mycelium.js/mycelium.js";
  createMycelium(document.getElementById("hero"));
</script>
```

The site always serves the latest version. To keep one, install a fixed version from npm or copy `mycelium.js` (and `audio.js`) to your own server. A seed grows the same mycelium within one version; a new minor version may grow it differently. Breaking API changes come only with a new major version.

### With music

1. Upload your song to the playground and tune the mycelium to it.
2. Copy the embed code. It carries every setting.
3. Host the MP3 on your server (same-origin or served with CORS) and replace `YOUR-SONG.mp3` in the one line that points to it, the `<audio>` inside the mycelium's `<div>`:

```html
<div id="mycelium" style="width:100%;height:100vh">
  <audio src="YOUR-SONG.mp3"></audio>
</div>
```

The embed code calls `attachMusic` from `audio.js` on the playground's site. It analyses the track and follows `audio.currentTime`, so seeking and pausing just work.

`attachMusic(m, audio, config?, options?)`:

| Argument  | Required | What it is                                                                                                                                                                                                                        |
| --------- | -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `m`       | yes      | The mycelium, as `createMycelium` returns it.                                                                                                                                                                                     |
| `audio`   | yes      | An `<audio>` (or `<video>`) element. Setting its `src` later analyses the new track.                                                                                                                                              |
| `config`  | no       | Which parts of the music drive what. Copy it from the embed code rather than writing it by hand. Left out, bursts follow the beat, pulses the notes, and the glow, size and hue of the dots follow loudness, bass and brightness. |
| `options` | no       | `{ autoplay }`: `true` (the default) starts the music at once, or on the visitor's first click or key press if the browser blocks that. `false` leaves `audio.play()` and `pause()` to your site.                                 |

It returns a handle; keep it (`const music = attachMusic(…)`) to use it. `music.ready` is a promise that fails if the track cannot load or no song is set (the mycelium keeps running without music), and `music.detach()` stops following the music. While the source is still `YOUR-SONG.mp3`, a message on the mycelium says no song is set.

## Options

`createMycelium(container, options?)`

- `container` is **required**: the element to fill, such as a `div`. Give it a size; the mycelium covers it and sits behind its content.
- `options` is optional, and so is every option in it. Anything left out takes the default below.

**Live** options can change while it runs, with `set()`. The others are fixed once it starts: to change them, call `destroy()` and `createMycelium()` again. The playground's embed code always writes out every option, with the playground's own defaults, so it looks the same everywhere.

### Shape

| Option    | Type                               | Range        | Default                         | Live | What it does                                                                                                                                                                                                             |
| --------- | ---------------------------------- | ------------ | ------------------------------- | ---- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `seed`    | number                             | 0 to 2³² − 1 | random                          | no   | Which mycelium grows. The same seed always grows the same one; read the one in use from `m.seed`.                                                                                                                        |
| `grows`   | `'toward'`, `'radial'`, `'inward'` |              | `'toward'`                      | no   | Toward: from `from` to `to`. Radial: out from `from` in every direction. Inward: from `tips` random spots around the edges toward `to`, stopping in a ragged ring around it. With `'toward'`, `spread: 1` is radial too. |
| `from`    | `[x, y]`                           | 0–1 each     | `[0.5, 1]` (bottom middle)      | no   | Where it starts, across the container: `[0, 0]` is the top left, `[1, 1]` the bottom right. Not used inward.                                                                                                             |
| `to`      | `[x, y]`                           | 0–1 each     | `[0.5, 0]`, inward `[0.5, 0.5]` | no   | The point the threads grow toward. They stop, a little ragged, along a line through it; put it on an edge to let them grow off the edge. Not used radial.                                                                |
| `targets` | `'one'`, `'random'`                |              | `'one'`                         | no   | Inward only: every thread heads for `to`, or each for its own random point.                                                                                                                                              |
| `spread`  | number                             | 0–1          | `0.35`                          | no   | How far the threads stray from the straight path: 0 a narrow stream, 1 every direction.                                                                                                                                  |
| `tips`    | number                             | 1–12         | `3`                             | no   | How many threads set off at the start. More fill the space faster.                                                                                                                                                       |
| `scale`   | number                             | 0.25–4       | `1`                             | no   | The size of everything: thread width, dots, the distances between branches, and speed. Unlike `zoom`, it grows a new network.                                                                                            |

### Growth

| Option          | Type    | Range    | Default           | Live | What it does                                                                                                                                          |
| --------------- | ------- | -------- | ----------------- | ---- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| `instant`       | boolean |          | `false`           | no   | `true` shows the threads fully grown at once, instead of growing out before your eyes. It costs a short pause on load, about 0.1 s on a large screen. |
| `instantNuclei` | boolean |          | `false`           | no   | With `instant`: `true` puts the dots in place at once too. `false` lets them stream out from the start, filling the threads within about 10 seconds.  |
| `growth`        | number  | 0–1      | `0.5`             | yes  | How fast the threads grow, from a slow creep (0) to fast (1).                                                                                         |
| `tipSpeed`      | number  | 4 and up | from `growth`: 90 | yes  | The growth speed in pixels per second (at `scale` 1). Overrides `growth`.                                                                             |
| `branching`     | number  | 0–1      | `0.35`            | yes  | How bushy it gets, from no side branches (0) to many (1).                                                                                             |
| `branchSpacing` | number  | 4 and up | from `branching`  | yes  | Pixels between side branches (at `scale` 1); smaller is bushier. Overrides `branching`.                                                               |
| `branchAngle`   | number  | 30–90    | from `branching`  | yes  | The angle side branches grow out at, in degrees; 90 is straight out to the side. Overrides `branching`.                                               |
| `joins`         | number  | 0–1      | `0.5`             | yes  | What a thread does when it meets another: cross over it (0) or join it and close a loop (1). Joins glow. Changes only meetings to come.               |
| `renewal`       | number  | 0–1      | `0`               | yes  | How fast old side branches fade away and grow back, as in a living fungus. 0 keeps everything.                                                        |

### Dots and motion

| Option       | Type    | Range | Default | Live | What it does                                                                                                                             |
| ------------ | ------- | ----- | ------- | ---- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| `density`    | number  | 0–1   | `0.5`   | yes  | How many dots (nuclei) stream through the threads, from none (0) to a crowd (1).                                                         |
| `drift`      | boolean |       | `true`  | yes  | The dots' speed, shine, size, grouping and number wander slowly on their own (see [Modulation](#modulation)). `false` keeps them steady. |
| `autoBursts` | boolean |       | `false` | yes  | A burst fires on its own every few seconds, and holds off for 10 s after one you fire.                                                   |
| `fps`        | number  | 10–60 | `30`    | yes  | Frames drawn per second. Fewer save battery; the motion keeps its speed and only looks less smooth.                                      |

### Look

| Option              | Type                           | Range    | Default      | Live | What it does                                                                                                                                                      |
| ------------------- | ------------------------------ | -------- | ------------ | ---- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `theme`             | `'cyan'`, `'green'`            |          | `'cyan'`     | yes  | The color of the dots and the background. The threads stay red unless you set `colors`.                                                                           |
| `colors`            | object                         |          | from `theme` | yes  | Your own colors, see [Your own theme](#your-own-theme).                                                                                                           |
| `backgroundPattern` | `'glow'`, `'lamp'`, `'trails'` |          | `'glow'`     | yes  | The pattern a background of 2–4 colors makes: `'glow'` a wide, softly drifting light; `'lamp'` a pool of light over dark grime; `'trails'` faint dark root paths. |
| `backgroundMotion`  | number                         | 0–20     | `5`          | yes  | How fast that background drifts: 0 holds it still, 5 is slow, 20 races.                                                                                           |
| `zoom`              | number                         | 1–8      | `1`          | yes  | Magnifies the picture and keeps it sharp.                                                                                                                         |
| `focus`             | `[x, y]`                       | 0–1 each | `[0.5, 0.5]` | yes  | The point the zoom centres on, counted like `from`. Near the edges the view stops at the edge.                                                                    |

Values outside a range are clamped to it, and values of the wrong type fall back to the default. A `seed` is wrapped into its range; a `scale` of 0 or less means 1.

## Your own theme

Pass `colors` with any CSS colors. Leave one out and it keeps the theme's color.

```js
createMycelium(document.getElementById('hero'), {
  colors: {
    hypha: '#c2410c', // the threads
    border: '#000000', // the dark outline of each thread and its faint halo
    tip: '#ff7a1a', // the growing ends
    nucleus: '#ffe0b0', // the dots streaming through, and bursts
    join: '#ffb04a', // the glow where threads join
    background: ['#0a0605', '#2a1410', '#3f1f14'], // behind it all
  },
});
```

`background` is a list of 1 to 4 colors. One color is a plain background; `['transparent']` lets your page show through, which suits dark pages (the glows add light, so they fade out on light ones). Two to four colors, darkest first, make a background that drifts slowly behind the network (see `backgroundPattern`). The other colors should be opaque. `border` is black unless you set it; on a light page, pick something close to your background.

## API

`createMycelium(container, options?)` returns:

- `burst(strength?)`: a bright wave of dots rushing out from where the threads started. Strength from 0 to 1, default 0.5.
- `modulate(values)`: changes the look while it runs, see [Modulation](#modulation).
- `modulation`: the current values of everything `modulate()` changes.
- `set(options)`: changes live options without regrowing. New `colors` replace the earlier ones.
- `regrow(seed?)`: starts over, with the same seed if you leave it out.
- `pause()`, `resume()`, `destroy()`.
- `seed`: the seed in use.
- `stats`: frame timings, the frame rate (`fps`) and counts (`nuclei`, `tips`); `done` turns true once the network has fully grown.

## Modulation

`modulate(values)` changes the look while it runs, for example from beats or audio levels. It takes two kinds of keys:

- **Levels** (synth people: CVs) take a number from 0 to 1 and stay there, like a knob.
- **Triggers** (gates) fire once, like a drum hit; the number sets how hard.

| Key           | Kind    | What 0 to 1 does                                                                       | Default              | Drifts             |
| ------------- | ------- | -------------------------------------------------------------------------------------- | -------------------- | ------------------ |
| `flow`        | level   | How fast the dots stream, from a third of normal to double                             | 0.5, normal          | yes                |
| `glow`        | level   | How much the dots shine, from normal to full glow                                      | 0                    | yes                |
| `hue`         | level   | Turns the colors of the dots, tips and join glows around the color wheel, −40° to +40° | 0.5, no change       | no                 |
| `swell`       | level   | How big the dots are, from normal to half again as big                                 | 0                    | yes                |
| `cluster`     | level   | Dots evenly spaced (0) or bunched into groups (1)                                      | 0.5                  | yes                |
| `density`     | level   | How many dots, like the `density` option                                               | the `density` option | yes, only below it |
| `burst`       | trigger | A bright wave of dots rushing out from where the threads started                       |                      |                    |
| `pulse`       | trigger | The dots bunch up and grow for a moment, then relax over 1.5 s, like a breath          |                      |                    |
| `pulseBranch` | trigger | The dots in a random fifth to third of the branches light up and grow briefly          |                      |                    |
| `flash`       | trigger | A random fifth to third of the points where threads join, branch or cross light up     |                      |                    |

```js
m.modulate({ flow: 0.7, glow: bass, burst: kick ? 1 : 0 });
m.modulate({ flow: null }); // flow goes back to drifting
```

- A number holds a level there until you change it. With `drift` on, the levels you have not set wander slowly on their own. `null` hands one back: to drifting, or to its default when `drift` is off (and always for `hue`). `modulate(null)` hands back all of them. Changes ease in.
- Each call with a trigger above 0 fires it once, at that strength; `true` is 1. Hits closer together than a frame merge into one, and flashes come at most three a second. A `burst` trigger at 1 equals `burst(0.5)`, so `burst()` can go twice as strong.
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
