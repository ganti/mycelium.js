import { afterEach, describe, expect, it, vi } from 'vitest';
import { trackTags } from './covers';

// ID3 v2.3, tag size 32: an APIC frame (latin1, image/png, front cover, no description) and 5 bytes of padding
function tagged() {
  const b = new Uint8Array(64);
  b.set([0x49, 0x44, 0x33, 3, 0, 0, 0, 0, 0, 32]);
  b.set([0x41, 0x50, 0x49, 0x43, 0, 0, 0, 17, 0, 0], 10);
  b.set([0, ...new TextEncoder().encode('image/png'), 0, 3, 0, 1, 2, 3, 4], 20);
  return b;
}

const ranged = (body: Uint8Array<ArrayBuffer>) =>
  vi.fn(async (_url: string, init?: RequestInit) => {
    const r = /bytes=0-(\d+)/.exec(
      (init?.headers as Record<string, string>)?.Range ?? '',
    );
    return r
      ? new Response(body.slice(0, Number(r[1]) + 1), { status: 206 })
      : new Response(body);
  });

afterEach(() => vi.unstubAllGlobals());

describe('trackTags', () => {
  it('reads the cover from the tag alone', async () => {
    const f = ranged(tagged());
    vi.stubGlobal('fetch', f);
    expect((await trackTags('/t1.mp3'))?.cover).toMatch(/^blob:/);
    expect(
      f.mock.calls.map((c) => (c[1]?.headers as Record<string, string>)?.Range),
    ).toEqual(['bytes=0-9', 'bytes=0-42']);
  });

  it('uses the whole body when the server ignores Range', async () => {
    const f = vi.fn(async () => new Response(tagged()));
    vi.stubGlobal('fetch', f);
    expect((await trackTags('/t2.mp3'))?.cover).toMatch(/^blob:/);
    expect(f).toHaveBeenCalledTimes(1);
  });

  it('is null without ID3, on a failed fetch or a 404', async () => {
    vi.stubGlobal('fetch', ranged(new Uint8Array(64).fill(0xff)));
    expect(await trackTags('/t3.mp3')).toBeNull();
    const noPic = tagged();
    noPic.fill(0, 10);
    vi.stubGlobal('fetch', ranged(noPic));
    expect((await trackTags('/t4.mp3'))?.cover).toBeUndefined();
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new TypeError('offline');
      }),
    );
    expect(await trackTags('/t5.mp3')).toBeNull();
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('', { status: 404 })),
    );
    expect(await trackTags('/t6.mp3')).toBeNull();
  });

  it('fetches one URL once', async () => {
    const f = ranged(tagged());
    vi.stubGlobal('fetch', f);
    const [a, b] = await Promise.all([
      trackTags('/t7.mp3'),
      trackTags('/t7.mp3'),
    ]);
    expect(a).toBe(b);
    expect(await trackTags('/t7.mp3')).toBe(a);
    expect(f).toHaveBeenCalledTimes(2);
  });
});
