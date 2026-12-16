import {
  connectedCvs,
  type MusicConfig,
  normalizeConfig,
  SONG_PLACEHOLDER,
} from '../src/audio/index';
import { toModulate, toOptions, type Values } from './fields';

/** Where embeds load mycelium from; `@<version>/dist/…` is appended. */
export const CDN_BASE = 'https://cdn.jsdelivr.net/npm/mycelium';
const json = (x: unknown) => JSON.stringify(x, null, 2).replace(/\n/g, '\n  ');

/** The copy-ready embed snippet for the current settings; `music` null means no music. */
export function embedCode(
  v: Values,
  music: MusicConfig | null,
  href: string,
  version: string,
): string {
  const pinned = Object.fromEntries(
    Object.entries(
      toModulate(v, music ? connectedCvs(music) : undefined),
    ).filter(([, x]) => typeof x === 'number'),
  );
  const lines = [
    // a comment must not contain `--`
    `<!-- Open these settings in the mycelium playground: ${href.replaceAll('--', '-%2D')} -->`,
    '<div id="mycelium" style="width:100%;height:100vh">',
    ...(music ? [`  <audio src="${SONG_PLACEHOLDER}"></audio>`] : []),
    '</div>',
    '<script type="module">',
    `  import { createMycelium } from '${CDN_BASE}@${version}/dist/mycelium.js';`,
    ...(music
      ? [
          `  import { attachMusic } from '${CDN_BASE}@${version}/dist/audio.js';`,
        ]
      : []),
    "  const el = document.getElementById('mycelium');",
    `  const m = createMycelium(el, ${json(toOptions(v))});`,
    ...(Object.keys(pinned).length ? [`  m.modulate(${json(pinned)});`] : []),
    ...(music
      ? [
          "  // autoplay: false leaves play() and pause() on el.querySelector('audio') to you",
          `  attachMusic(m, el.querySelector('audio'), ${json(normalizeConfig(music))}, { autoplay: true });`,
        ]
      : []),
    '</script>',
  ];
  return lines.join('\n');
}
