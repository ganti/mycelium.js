// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { Mycelium } from '../index';
import { attachMusic } from './attach';
import { DEFAULT_CONFIG, type MusicConfig } from './config';

const SR = 44100;

function clicks(seconds: number): Float32Array {
  const a = new Float32Array(seconds * SR);
  for (let t = 0; t < seconds; t += 0.5)
    for (let i = 0; i < 0.01 * SR; i++)
      a[Math.round(t * SR) + i] = 0.8 * Math.sin((2 * Math.PI * 80 * i) / SR);
  return a;
}

const decode = vi.fn();
let frames: (() => void)[] = [];
const runFrame = () => {
  const f = frames;
  frames = [];
  for (const cb of f) cb();
};

class FakeContext {
  decodeAudioData = decode;
}

function fakeMycelium() {
  const modulate = vi.fn();
  return { modulate, m: { modulate } as unknown as Mycelium };
}

function fakeMedia(src = 'a.mp3') {
  const media = document.createElement('audio');
  Object.defineProperty(media, 'currentSrc', {
    get: () => src,
    configurable: true,
  });
  Object.defineProperty(media, 'currentTime', {
    value: 1,
    writable: true,
  });
  Object.defineProperty(media, 'paused', { value: true, configurable: true });
  return {
    media,
    setSrc(s: string) {
      src = s;
      media.dispatchEvent(new Event('loadedmetadata'));
    },
  };
}

beforeEach(() => {
  frames = [];
  decode.mockReset();
  decode.mockImplementation(async () => {
    const c = clicks(6);
    return {
      numberOfChannels: 2,
      sampleRate: SR,
      getChannelData: () => c,
    };
  });
  vi.stubGlobal('fetch', async () => ({
    ok: true,
    arrayBuffer: async () => new ArrayBuffer(8),
  }));
  vi.stubGlobal('OfflineAudioContext', FakeContext);
  vi.stubGlobal('requestAnimationFrame', (cb: () => void) => frames.push(cb));
  vi.stubGlobal('cancelAnimationFrame', () => {
    frames = [];
  });
});
afterEach(() => vi.unstubAllGlobals());

it('ready resolves and modulate gets only connected keys', async () => {
  const { m, modulate } = fakeMycelium();
  const { media } = fakeMedia();
  const h = attachMusic(m, media);
  await h.ready;
  runFrame();
  expect(modulate).toHaveBeenCalledTimes(1);
  const keys = Object.keys(modulate.mock.calls[0][0]).sort();
  expect(keys).toEqual(['burst', 'glow', 'hue', 'pulse', 'swell']);
  h.detach();
});

it('a fetch failure rejects ready and never calls modulate', async () => {
  vi.stubGlobal('fetch', async () => {
    throw new Error('offline');
  });
  const { m, modulate } = fakeMycelium();
  const h = attachMusic(m, fakeMedia().media);
  await expect(h.ready).rejects.toThrow('offline');
  runFrame();
  expect(modulate).not.toHaveBeenCalled();
});

it('setConfig recompiles without decoding again', async () => {
  const { m } = fakeMycelium();
  const h = attachMusic(m, fakeMedia().media);
  await h.ready;
  const before = h.program();
  h.setConfig({ ...DEFAULT_CONFIG, crossover: [200, 3000] });
  expect(decode).toHaveBeenCalledTimes(1);
  expect(h.program()).not.toBe(before);
  expect(h.analysis()?.crossover).toEqual([200, 3000]);
  h.detach();
});

it('setTarget moves the drive without re-analysing', async () => {
  const a = fakeMycelium();
  const b = fakeMycelium();
  const h = attachMusic(a.m, fakeMedia().media);
  await h.ready;
  h.setTarget(b.m);
  runFrame();
  expect(b.modulate).toHaveBeenCalledTimes(1);
  expect(a.modulate).toHaveBeenCalledTimes(1);
  expect(a.modulate.mock.calls[0][0].glow).toBeNull();
  expect(decode).toHaveBeenCalledTimes(1);
  h.detach();
});

it('setConfig releases outputs no longer connected', async () => {
  const { m, modulate } = fakeMycelium();
  const h = attachMusic(m, fakeMedia().media);
  await h.ready;
  const next: MusicConfig = {
    ...DEFAULT_CONFIG,
    triggers: DEFAULT_CONFIG.triggers.filter((t) => t.output !== 'glow'),
  };
  h.setConfig(next);
  expect(modulate).toHaveBeenCalledTimes(1);
  expect(modulate.mock.calls[0][0].glow).toBeNull();
  runFrame();
  expect('glow' in modulate.mock.calls[1][0]).toBe(false);
  h.detach();
});

it('a new src re-analyses and reports loading then ready', async () => {
  const { m, modulate } = fakeMycelium();
  const { media, setSrc } = fakeMedia();
  const h = attachMusic(m, media);
  const log: string[] = [];
  h.onStatus((s) => log.push(s));
  await h.ready;
  log.length = 0;
  setSrc('b.mp3');
  expect(log).toEqual(['loading']);
  expect(modulate).toHaveBeenCalledTimes(1);
  await vi.waitFor(() => expect(log).toEqual(['loading', 'ready']));
  expect(decode).toHaveBeenCalledTimes(2);
  h.detach();
});

it('detach releases only its CVs', async () => {
  const { m, modulate } = fakeMycelium();
  const h = attachMusic(m, fakeMedia().media);
  await h.ready;
  h.detach();
  const last = modulate.mock.calls.at(-1)?.[0];
  expect(last).toMatchObject({ glow: null, swell: null, hue: null });
  expect('flow' in last).toBe(false);
  h.detach();
  expect(modulate).toHaveBeenCalledTimes(1);
});

it('a stale decode is never installed after a src change', async () => {
  const { m } = fakeMycelium();
  const { media, setSrc } = fakeMedia();
  let finish: (v: unknown) => void = () => {};
  const buf = (n: number) => ({
    numberOfChannels: 1,
    sampleRate: SR,
    getChannelData: () => clicks(n),
  });
  decode.mockImplementationOnce(() => new Promise((r) => (finish = r)));
  const h = attachMusic(m, media);
  const log: string[] = [];
  h.onStatus((s) => log.push(s));
  await vi.waitFor(() => expect(decode).toHaveBeenCalledTimes(1));
  setSrc('b.mp3');
  await vi.waitFor(() => expect(log).toEqual(['loading', 'ready']));
  const installed = h.analysis();
  finish(buf(3));
  await new Promise((r) => setTimeout(r, 20));
  expect(h.analysis()).toBe(installed);
  expect(log).toEqual(['loading', 'ready']);
  h.detach();
});

it('detach while decoding never calls modulate afterwards', async () => {
  const { m, modulate } = fakeMycelium();
  let finish: (v: unknown) => void = () => {};
  decode.mockImplementationOnce(() => new Promise((r) => (finish = r)));
  const h = attachMusic(m, fakeMedia().media);
  await vi.waitFor(() => expect(decode).toHaveBeenCalledTimes(1));
  h.detach();
  finish({
    numberOfChannels: 1,
    sampleRate: SR,
    getChannelData: () => clicks(3),
  });
  await new Promise((r) => setTimeout(r, 20));
  runFrame();
  h.setConfig(DEFAULT_CONFIG);
  expect(modulate).not.toHaveBeenCalled();
  expect(h.analysis()).toBeNull();
});

it('a decode failure rejects ready', async () => {
  decode.mockRejectedValueOnce(new Error('bad audio'));
  const h = attachMusic(fakeMycelium().m, fakeMedia().media);
  await expect(h.ready).rejects.toThrow('bad audio');
});

it('an empty source loads nothing until loadedmetadata', async () => {
  const fetchSpy = vi.fn(async () => ({
    ok: true,
    arrayBuffer: async () => new ArrayBuffer(8),
  }));
  vi.stubGlobal('fetch', fetchSpy);
  const { media, setSrc } = fakeMedia('');
  const h = attachMusic(fakeMycelium().m, media);
  expect(fetchSpy).not.toHaveBeenCalled();
  setSrc('a.mp3');
  await h.ready;
  expect(fetchSpy).toHaveBeenCalledTimes(1);
  h.detach();
});

it('detach during a load rejects ready', async () => {
  const h = attachMusic(fakeMycelium().m, fakeMedia().media);
  h.detach();
  await expect(h.ready).rejects.toThrow('detached');
});

it('the same src retries after a failed load', async () => {
  let fail = true;
  vi.stubGlobal('fetch', async () => {
    if (fail) throw new Error('offline');
    return { ok: true, arrayBuffer: async () => new ArrayBuffer(8) };
  });
  const { media, setSrc } = fakeMedia();
  const h = attachMusic(fakeMycelium().m, media);
  await expect(h.ready).rejects.toThrow('offline');
  fail = false;
  setSrc('a.mp3');
  await vi.waitFor(() => expect(h.analysis()).not.toBeNull());
  h.detach();
});

it('DEFAULT_CONFIG is deeply frozen', () => {
  expect(Object.isFrozen(DEFAULT_CONFIG)).toBe(true);
  expect(Object.isFrozen(DEFAULT_CONFIG.crossover)).toBe(true);
  expect(Object.isFrozen(DEFAULT_CONFIG.triggers)).toBe(true);
  expect(Object.isFrozen(DEFAULT_CONFIG.triggers[0])).toBe(true);
});

const NO_SONG =
  'Music embedded, but no song set. Replace YOUR-SONG.mp3 in the embed code.';
const gesture = () => document.dispatchEvent(new Event('pointerup'));

it('placeholder shows the message and rejects ready', async () => {
  const fetchSpy = vi.fn();
  vi.stubGlobal('fetch', fetchSpy);
  const { m } = fakeMycelium();
  const { media } = fakeMedia('https://x.test/a/YOUR-SONG.mp3');
  const play = vi.fn();
  media.play = play;
  const box = document.createElement('div');
  box.append(media);
  const h = attachMusic(m, media);
  await expect(h.ready).rejects.toThrow('no song set');
  expect(box.textContent).toBe(NO_SONG);
  expect(fetchSpy).not.toHaveBeenCalled();
  expect(play).not.toHaveBeenCalled();
});

it('a real src after the placeholder removes the message and loads', async () => {
  const fetchSpy = vi.fn(async () => ({
    ok: true,
    arrayBuffer: async () => new ArrayBuffer(8),
  }));
  vi.stubGlobal('fetch', fetchSpy);
  const { m } = fakeMycelium();
  const { media, setSrc } = fakeMedia('YOUR-SONG.mp3');
  media.play = vi.fn();
  const box = document.createElement('div');
  box.append(media);
  const h = attachMusic(m, media);
  await expect(h.ready).rejects.toThrow('no song set');
  setSrc('b.mp3');
  expect(box.textContent).toBe('');
  expect(fetchSpy).toHaveBeenCalledTimes(1);
  expect(fetchSpy).toHaveBeenCalledWith('b.mp3');
  h.detach();
});

it('autoplay plays at once', () => {
  const { m } = fakeMycelium();
  const { media } = fakeMedia();
  const play = vi.fn().mockResolvedValue(undefined);
  media.play = play;
  attachMusic(m, media).detach();
  expect(play).toHaveBeenCalledTimes(1);
});

it('blocked autoplay starts on the first gesture', async () => {
  const { m } = fakeMycelium();
  const { media } = fakeMedia();
  const play = vi
    .fn()
    .mockRejectedValueOnce(new Error('blocked'))
    .mockResolvedValue(undefined);
  media.play = play;
  const h = attachMusic(m, media);
  await Promise.resolve();
  await Promise.resolve();
  gesture();
  expect(play).toHaveBeenCalledTimes(2);
  await Promise.resolve();
  await Promise.resolve();
  gesture();
  expect(play).toHaveBeenCalledTimes(2);
  h.detach();
});

it('a gesture whose play is rejected keeps listening', async () => {
  const { m } = fakeMycelium();
  const { media } = fakeMedia();
  const play = vi
    .fn()
    .mockRejectedValueOnce(new Error('blocked'))
    .mockRejectedValueOnce(new Error('blocked'))
    .mockResolvedValue(undefined);
  media.play = play;
  const h = attachMusic(m, media);
  await Promise.resolve();
  await Promise.resolve();
  gesture();
  await Promise.resolve();
  await Promise.resolve();
  gesture();
  expect(play).toHaveBeenCalledTimes(3);
  h.detach();
});

it('autoplay false never plays', async () => {
  const { m } = fakeMycelium();
  const { media } = fakeMedia();
  const play = vi.fn().mockRejectedValue(new Error('blocked'));
  media.play = play;
  const h = attachMusic(m, media, DEFAULT_CONFIG, { autoplay: false });
  await Promise.resolve();
  gesture();
  expect(play).not.toHaveBeenCalled();
  h.detach();
});

it('detach drops the pending gesture', async () => {
  const { m } = fakeMycelium();
  const { media } = fakeMedia();
  const play = vi.fn().mockRejectedValue(new Error('blocked'));
  media.play = play;
  const h = attachMusic(m, media);
  await Promise.resolve();
  await Promise.resolve();
  h.detach();
  gesture();
  expect(play).toHaveBeenCalledTimes(1);
});

it('a failed load logs an error', async () => {
  vi.stubGlobal('fetch', async () => ({ ok: false, status: 404 }));
  const err = vi.spyOn(console, 'error').mockImplementation(() => {});
  const { m } = fakeMycelium();
  const { media } = fakeMedia();
  media.play = vi.fn().mockResolvedValue(undefined);
  const h = attachMusic(m, media);
  await expect(h.ready).rejects.toThrow('fetch 404');
  expect(err).toHaveBeenCalled();
  err.mockRestore();
});
