import { describe, expect, it } from 'vitest';
import { DEFAULT_CONFIG, normalizeConfig } from '../audio/index';
import { embedCode } from './embed';
import { decodeHash, toOptions } from './fields';

const h = 'http://x/#a=b';
const json = (s: string, after: string) => {
  const i = s.indexOf(after) + after.length;
  for (let j = i; j < s.length; j++) {
    try {
      return JSON.parse(s.slice(i, j + 1));
    } catch {
      // keep growing until the slice is one JSON value
    }
  }
  throw new Error('no json');
};
const cfg = (cv: string) =>
  normalizeConfig({
    v: 2,
    triggers: [{ source: 'loud', rule: 'cv', output: cv }],
  });

describe('embedCode', () => {
  it('carries inward growth', () => {
    expect(embedCode({ seed: 1, grows: 'inward' }, null, h)).toContain(
      '"grows": "inward"',
    );
  });
  it('carries every option', () => {
    const v = decodeHash('seed=7&growth=0.8&theme=ember');
    const s = embedCode(v, null, h);
    expect(json(s, 'createMycelium(el, ')).toEqual(toOptions(v));
    expect(s).toContain('"theme": "ember"');
  });

  it('without music has no audio', () => {
    const s = embedCode(decodeHash('seed=7'), null, h);
    for (const x of ['attachMusic', '<audio', 'audio.js'])
      expect(s).not.toContain(x);
    expect(s).toContain(
      "import { createMycelium } from 'http://x/mycelium.js';",
    );
  });

  it('with music', () => {
    const s = embedCode(decodeHash('seed=7'), DEFAULT_CONFIG, h);
    expect(s).toContain('<audio src="YOUR-SONG.mp3">');
    expect(s).toContain("import { attachMusic } from 'http://x/audio.js';");
    expect(s).toContain('{ autoplay: true }');
    expect(json(s, "el.querySelector('audio'), ")).toEqual(
      normalizeConfig(DEFAULT_CONFIG),
    );
  });

  it('driven CVs are not pinned', () => {
    const v = decodeHash('seed=7&mod.flow=0.7&mod.glow=0.2');
    const pinned = (m: ReturnType<typeof cfg> | null) =>
      json(embedCode(v, m, h), 'm.modulate(');
    const rest = { hue: 0.5, swell: 0, cluster: 0 };
    expect(pinned(cfg('flow'))).toEqual({ glow: 0.2, ...rest });
    expect(pinned(null)).toEqual({ flow: 0.7, glow: 0.2, ...rest });
    expect(embedCode(decodeHash('seed=7&drift=1'), null, h)).not.toContain(
      'm.modulate',
    );
  });

  it('loads the library from the page folder', () => {
    for (const href of [
      'https://ganti.github.io/mycelium.js/index.html#seed=7',
      'https://ganti.github.io/mycelium.js/#a/b',
    ]) {
      const s = embedCode(decodeHash('seed=7'), null, href);
      expect(s).toContain('https://ganti.github.io/mycelium.js/mycelium.js');
      expect(s).not.toContain('jsdelivr');
    }
  });

  it('the link comment stays one comment', () => {
    const s = embedCode(decodeHash('seed=7'), null, 'http://x/#a=--b');
    const first = s.split('\n')[0];
    expect(first.endsWith('-->')).toBe(true);
    expect(first).toContain('-%2Db');
    expect(first.slice(4, -3)).not.toContain('--');
  });
});
