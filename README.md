# mycelium.js

[![Tests](https://github.com/ganti/mycelium.js/actions/workflows/Tests.yml/badge.svg)](https://github.com/ganti/mycelium.js/actions/workflows/Tests.yml)
[![Publish Playground](https://github.com/ganti/mycelium.js/actions/workflows/PublishPlayground.yml/badge.svg?branch=main)](https://github.com/ganti/mycelium.js/actions/workflows/PublishPlayground.yml)
[![Publish NPM](https://github.com/ganti/mycelium.js/actions/workflows/PublishNPM.yml/badge.svg?branch=main)](https://github.com/ganti/mycelium.js/actions/workflows/PublishNPM.yml)

A living mycelium for your canvas. Red threads (hyphae) grow from a single point, branch and join, while glowing dots (nuclei) stream through them in pulses. One seed, one mycelium: the same number always grows the same way.

[![Red threads with glowing dots: a mycelium grown by mycelium.js. Opens the playground.](https://raw.githubusercontent.com/ganti/mycelium.js/main/docs/hero.jpg)](https://ganti.github.io/mycelium.js/)

**Start in the [playground](https://ganti.github.io/mycelium.js/).** Try the settings, colors and modulations, play it to your own song, and copy the embed code when it looks right. No need to work out the options by hand.

- **No dependencies.** Drop it into any `div` with one module import.
- **Playable.** `burst()` and `modulate()` take beats, audio levels or anything else you feed them.
- **Music-ready.** `audio.js` analyses a track and plays the mycelium along with it.
- **Polite.** Pauses off screen, stays still with `prefers-reduced-motion`.

## Install

The easiest way is the embed code from the [playground](https://ganti.github.io/mycelium.js/): paste it into your page and you are done.

To write the code yourself, load it from a CDN:

```js
import { createMycelium } from 'https://cdn.jsdelivr.net/npm/mycelium@1/dist/mycelium.js';
import { attachMusic } from 'https://cdn.jsdelivr.net/npm/mycelium@1/dist/audio.js'; // only for music
```

Or install it from npm, for a bundler. The package is called `mycelium`:

```sh
npm install mycelium
```

```js
import { createMycelium } from 'mycelium';
import { attachMusic } from 'mycelium/audio';
```

## Example

The quickest way to your own page is the [playground](https://ganti.github.io/mycelium.js/): set it up there and copy its embed code. Or start from this complete page, which fills the screen behind a headline:

```html
<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>My mycelium</title>
    <style>
      body { margin: 0; font-family: sans-serif; color: white; }
      #hero { height: 100vh; display: grid; place-items: center; }
    </style>
  </head>
  <body>
    <div id="hero">
      <h1>Your headline</h1>
    </div>
    <script type="module">
      import { createMycelium } from 'https://cdn.jsdelivr.net/npm/mycelium@1/dist/mycelium.js';
      createMycelium(document.getElementById('hero'), {
        theme: 'ember',
        growFrom: [0.5, 1], // bottom middle
        growTo: [0.5, 0], // toward the top
      });
    </script>
  </body>
</html>
```

## Usage

Give it a container with a size; it fills it. Your content goes inside the container: the mycelium stays behind it and lets clicks through.

```html
<div id="hero" style="height: 100vh">
  <h1>Your headline</h1>
</div>
```

### Standalone

```js
import { createMycelium } from 'https://cdn.jsdelivr.net/npm/mycelium@1/dist/mycelium.js';

const m = createMycelium(document.getElementById('hero'), {
  seed: Math.random() * 2 ** 32, // a new mycelium on every reload; a fixed number keeps one
  growFrom: [0, 1], // start bottom-left
  growTo: [1, 0.5], // grow toward the right edge
});
```

In a plain HTML page, use a module script:

```html
<script type="module">
  import { createMycelium } from "https://cdn.jsdelivr.net/npm/mycelium@1/dist/mycelium.js";
  createMycelium(document.getElementById("hero"));
</script>
```

### With music

1. Upload your song to the playground and tune the mycelium to it.
2. Copy the embed code. It carries every setting.
3. Host the MP3 on your server (same-origin or served with CORS) and replace `YOUR-SONG.mp3` in the one line that points to it, the `<audio>` inside the mycelium's `<div>`:

```html
<div id="mycelium" style="width:100%;height:100vh">
  <audio src="YOUR-SONG.mp3"></audio>
</div>
```

The embed code calls `attachMusic` from `audio.js`. It analyses the track and follows `audio.currentTime`, so seeking and pausing just work.

`attachMusic(m, audio, config, options)`, where only `m` and `audio` are required:

| Argument  | Required | What it is                                                                                                                                                                                                                        |
| --------- | -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `m`       | yes      | The mycelium, as `createMycelium` returns it.                                                                                                                                                                                     |
| `audio`   | yes      | An `<audio>` (or `<video>`) element. Setting its `src` later analyses the new track.                                                                                                                                              |
| `config`  | no       | Which parts of the music drive what. Copy it from the embed code rather than writing it by hand. Left out, bursts follow the beat, pulses the notes, and the glow, size and hue of the dots follow loudness, bass and brightness. |
| `options` | no       | `{ autoplay }`: `true` (the default) starts the music at once, or on the visitor's first click or key press if the browser blocks that. `false` leaves `audio.play()` and `pause()` to your site.                                 |

It returns a handle; keep it (`const music = attachMusic(…)`) to use it. `music.ready` is a promise that fails if the track cannot load or no song is set (the mycelium keeps running without music), and `music.detach()` stops following the music. While the source is still `YOUR-SONG.mp3`, a message on the mycelium says no song is set.

## Options

The easiest way to set them is the [playground](https://ganti.github.io/mycelium.js/): every setting there has help, and its embed code writes out all of them for you.

`createMycelium(container, options)`

- `container` is **required**: the element to fill, such as a `div`. Give it a size; the mycelium covers it and sits behind its content.
- `options` is optional, and so is every option in it. Anything left out takes the default below.

`set()` changes options while it runs. The options under Shape, `instantBranches` and `instantNuclei` are fixed once it starts: to change them, call `destroy()` and `createMycelium()` again.

### Shape

| Option     | Type                               | Range    | Default                         | What it does                                                                                                                                                                                                                                             |
| ---------- | ---------------------------------- | -------- | ------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `seed`     | number                             | 0 to 2³² | random                          | Which mycelium grows. The same seed always grows the same one; read the one in use from `m.seed`.                                                                                                                                                        |
| `grows`    | `'toward'`, `'radial'`, `'inward'` |          | `'toward'`                      | Toward: from `growFrom` to `growTo`. Radial: out from `growFrom` in every direction. Inward: from `tips` random spots around the edges toward `growTo`, stopping in a ragged ring around it. With `'toward'`, `spread: 1` also grows in every direction. |
| `growFrom` | `[x, y]`                           | 0–1 each | `[0.5, 1]` (bottom middle)      | Where it starts: `[0, 0]` is the top left of the container, `[1, 1]` the bottom right. Ignored when `grows` is `'inward'`.                                                                                                                               |
| `growTo`   | `[x, y]`                           | 0–1 each | `[0.5, 0]`, inward `[0.5, 0.5]` | The point the threads grow toward. They stop, a little ragged, along a line through it; put it on an edge to let them grow off the edge. Ignored when `grows` is `'radial'`.                                                                             |
| `targets`  | `'one'`, `'random'`                |          | `'one'`                         | Inward only: every thread heads for `growTo`, or each for its own random point.                                                                                                                                                                          |
| `spread`   | number                             | 0–1      | `0.35`                          | How far the threads stray from the straight path: 0 a narrow stream, 1 every direction.                                                                                                                                                                  |
| `tips`     | number                             | 1–16     | `5`                             | How many threads set off at the start. More fill the space faster.                                                                                                                                                                                       |
| `scale`    | number                             | 0.25–4   | `1`                             | The size of everything: thread width, dots, the distances between branches, and speed. Unlike `zoom`, it grows a new network.                                                                                                                            |

### Growth

| Option            | Type    | Range    | Default                     | What it does                                                                                                                                                 |
| ----------------- | ------- | -------- | --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `instantBranches` | boolean |          | `false`                     | `true` shows the threads fully grown at once, instead of growing out before your eyes. It costs a short pause on load, about 0.1 s on a large screen.        |
| `instantNuclei`   | boolean |          | `false`                     | With `instantBranches`: `true` puts the dots in place at once too. `false` lets them stream out from the start, filling the threads within about 10 seconds. |
| `growth`          | number  | 0–1      | `0.5`                       | How fast the threads grow, from a slow creep (0) to fast (1).                                                                                                |
| `tipSpeed`        | number  | 4 and up | set by `growth` (90 at 0.5) | The growth speed in pixels per second (at `scale` 1). Overrides `growth`.                                                                                    |
| `branching`       | number  | 0–1      | `0.35`                      | How bushy it gets, from no side branches (0) to many (1).                                                                                                    |
| `branchSpacing`   | number  | 4 and up | from `branching`            | Pixels between side branches (at `scale` 1); smaller is bushier. Overrides `branching`.                                                                      |
| `branchAngle`     | number  | 30–90    | from `branching`            | The angle side branches grow out at, in degrees; 90 is straight out to the side. Overrides `branching`.                                                      |
| `joins`           | number  | 0–1      | `0.5`                       | What a thread does when it meets another: cross over it (0) or join it and close a loop (1). Joins glow. Changes only meetings to come.                      |
| `renewal`         | number  | 0–1      | `0`                         | How fast old side branches fade away and grow back, as in a living fungus. 0 keeps everything.                                                               |

### Dots and motion

| Option       | Type    | Range | Default | What it does                                                                                                                             |
| ------------ | ------- | ----- | ------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| `density`    | number  | 0–1   | `0.5`   | How many dots (nuclei) stream through the threads, from none (0) to a crowd (1).                                                         |
| `drift`      | boolean |       | `true`  | The dots' speed, shine, size, grouping and number wander slowly on their own (see [Modulation](#modulation)). `false` keeps them steady. |
| `autoBursts` | boolean |       | `false` | A burst fires on its own every few seconds, and holds off for 10 s after one you fire.                                                   |
| `fps`        | number  | 10–60 | `30`    | Frames drawn per second. Fewer look less smooth.                                                                                         |

### Look

| Option              | Type                           | Range    | Default      | What it does                                                                                                                                                      |
| ------------------- | ------------------------------ | -------- | ------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `theme`             | a theme name                   |          | `'cyan'`     | The colors of the threads, dots and background, see [Themes](#themes).                                                                                            |
| `colors`            | object                         |          | from `theme` | Your own colors on top of the theme, see [Your own theme](#your-own-theme).                                                                                       |
| `backgroundPattern` | `'glow'`, `'lamp'`, `'trails'` |          | `'glow'`     | The pattern a background of 2–4 colors makes: `'glow'` a wide, softly drifting light; `'lamp'` a pool of light over dark grime; `'trails'` faint dark root paths. |
| `backgroundMotion`  | number                         | 0–20     | `5`          | How fast that background drifts: 0 holds it still, 5 is slow, 20 races.                                                                                           |
| `zoom`              | number                         | 1–8      | `1`          | Magnifies the picture and keeps it sharp.                                                                                                                         |
| `zoomFocus`         | `[x, y]`                       | 0–1 each | `[0.5, 0.5]` | The point the zoom centres on, counted like `growFrom`. Near the edges the view stops at the edge.                                                                |

Values outside a range are clamped to it, and values of the wrong type fall back to the default. A `seed` is wrapped into its range; a `scale` of 0 or less means 1.

## Themes

`theme` takes one of 15 names: `'cyan'`, `'green'`, `'ember'`, `'amber_bone'`, `'rust_violet'`, `'peat_violet'`, `'walnut_gold'`, `'clay_mint'`, `'ash_ember'`, `'blood_bone'`, `'copper'`, `'plum'`, `'smoke_gold'`, `'crimson_gold'`, `'sage_rose'`. See them all in the [playground](https://ganti.github.io/mycelium.js/). Each one comes with its own dark background that drifts slowly.

### Your own theme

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

`background` is a list of 1 to 4 colors. One color is a plain background; `['transparent']` lets your page show through, which suits dark pages (the glows add light, so they fade out on light ones). Two to four colors, darkest first, make a background that drifts slowly behind the network (see `backgroundPattern`). All colors except `background` should be opaque. `border` is black unless you set it; on a light page, pick something close to your background.

## API

`createMycelium(container, options)` returns:

- `burst(strength)`: a bright wave of dots rushing out from where the threads started. `strength` is optional, from 0 to 1, default 0.5.
- `modulate(values)`: changes the look while it runs, see [Modulation](#modulation).
- `modulation`: the current values of everything `modulate()` changes.
- `set(options)`: changes live options without regrowing. New `colors` replace the earlier ones.
- `regrow(seed)`: starts over, with the same seed if you leave it out.
- `pause()`, `resume()`, `destroy()`.
- `seed`: the seed in use.
- `stats`: frame timings, the frame rate (`fps`) and counts (`nuclei`, `tips`); `done` turns true once the network has fully grown.

## Modulation

`modulate(values)` changes the look while it runs, for example from beats or audio levels. The quickest way to understand what each one does is to try them in the [playground](https://ganti.github.io/mycelium.js/).

It takes two kinds of keys:

- **Levels** take a number from 0 to 1 and stay there, like a knob. (In synthesizer terms: a CV.)
- **Triggers** fire once, like a drum hit; the number sets how hard. (A gate.)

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
m.modulate({ glow: 0.8 }); // a level: the dots shine brighter until you change it
m.modulate({ pulse: 1 }); // a trigger: one pulse, for example on every kick drum
m.modulate({ glow: null }); // glow goes back to drifting
```

With music, `attachMusic` makes these calls for you: by default the beat fires bursts, each note a pulse, and the loudness, bass and brightness of the song drive the glow, size and hue of the dots.

- A number holds a level there until you change it. With `drift` on, the levels you have not set wander slowly on their own. `null` releases a level: it drifts again if `drift` is on, otherwise it returns to its default (`hue` always returns to its default). `modulate(null)` releases all of them. Changes ease in.
- Each call with a trigger above 0 fires it once, at that strength; `true` is 1. Hits closer together than a frame merge into one, and flashes come at most three a second. `modulate({ burst: 1 })` is as strong as `burst(0.5)`, so `burst(1)` is twice as strong.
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

`npm run dev` runs the playground locally: Simple, Advanced and Expert tabs with help on every setting, color themes, zoom on the picture, and the music editor that maps parts of a song to the mycelium (press D). Every setting lives in the URL, so a copied link shows the same mycelium. It is not part of the npm package.

## License

MIT
