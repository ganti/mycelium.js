import { describe, expect, it } from 'vitest';
import { DEFAULT_CONFIG, normalizeConfig } from '../src/audio/index';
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
  it('carries every option', () => {
    const v = decodeHash('seed=7&growth=0.8&theme=ember');
    const s = embedCode(v, null, h, '1.2.3');
    expect(json(s, 'createMycelium(el, ')).toEqual(toOptions(v));
    expect(s).not.toContain('ember');
  });

  it('without music has no audio', () => {
    const s = embedCode(decodeHash('seed=7'), null, h, '1.2.3');
    for (const x of ['attachMusic', '<audio', 'audio.js'])
      expect(s).not.toContain(x);
    expect(s).toContain('mycelium@1.2.3/dist/mycelium.js');
  });

  it('with music', () => {
    const s = embedCode(decodeHash('seed=7'), DEFAULT_CONFIG, h, '1.2.3');
    expect(s).toContain('<audio src="YOUR-SONG.mp3">');
    expect(s).toContain('{ autoplay: true }');
    expect(json(s, "el.querySelector('audio'), ")).toEqual(
      normalizeConfig(DEFAULT_CONFIG),
    );
  });

  it('driven CVs are not pinned', () => {
    const v = decodeHash('seed=7&mod.flow=0.7&mod.glow=0.2');
    const pinned = (m: ReturnType<typeof cfg> | null) =>
      json(embedCode(v, m, h, '1'), 'm.modulate(');
    expect(pinned(cfg('flow'))).toEqual({ glow: 0.2 });
    expect(pinned(null)).toEqual({ flow: 0.7, glow: 0.2 });
    expect(embedCode(decodeHash('seed=7'), null, h, '1')).not.toContain(
      'm.modulate',
    );
  });

  it('the link comment stays one comment', () => {
    const s = embedCode(decodeHash('seed=7'), null, 'http://x/#a=--b', '1');
    const first = s.split('\n')[0];
    expect(first.endsWith('-->')).toBe(true);
    expect(first).toContain('-%2Db');
    expect(first.slice(4, -3)).not.toContain('--');
  });
});
