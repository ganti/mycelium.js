import { describe, expect, it } from 'vitest';
import { readID3 } from './id3';

describe('readID3', () => {
  it('returns on a v2.3 frame with a size that would go backwards', () => {
    const b = new Uint8Array(64);
    b.set([0x49, 0x44, 0x33, 3, 0, 0, 0, 0, 0, 54]); // ID3 v2.3, tag size 54
    b.set([0x54, 0x49, 0x54, 0x32, 0xff, 0xff, 0xff, 0xf6], 10); // TIT2, size FF FF FF F6
    expect(readID3(b.buffer).title).toBeUndefined();
  });

  it('reads a title', () => {
    const b = new Uint8Array(32);
    b.set([0x49, 0x44, 0x33, 3, 0, 0, 0, 0, 0, 22]);
    b.set([0x54, 0x49, 0x54, 0x32, 0, 0, 0, 3, 0, 0, 0, 0x48, 0x69], 10); // TIT2 latin1 "Hi"
    expect(readID3(b.buffer).title).toBe('Hi');
  });

  const comm = (text: string) => {
    const t = new TextEncoder().encode(text);
    const b = new Uint8Array(30 + t.length);
    b.set([0x49, 0x44, 0x33, 3, 0, 0, 0, 0, 0, 20 + t.length]);
    b.set([0x43, 0x4f, 0x4d, 0x4d, 0, 0, 0, 5 + t.length, 0, 0], 10); // COMM
    b.set([0, 0x65, 0x6e, 0x67, 0, ...t], 20); // latin1, "eng", empty description
    return readID3(b.buffer);
  };

  it('keeps the links in the order the comment gives them', () => {
    const id = comm(
      'Visit https://a.bandcamp.com [SoundCloud: http://soundcloud.com/a] [YouTube: https://www.youtube.com/a] [skip to: 2.3]',
    );
    expect(id.links).toEqual([
      { url: 'https://a.bandcamp.com' },
      { url: 'http://soundcloud.com/a', label: 'SoundCloud' },
      { url: 'https://www.youtube.com/a', label: 'YouTube' },
    ]);
    expect(
      comm(
        '[Bandcamp: https://b.bandcamp.com] then https://soundcloud.com/b.',
      ).links.map((l) => l.url),
    ).toEqual(['https://b.bandcamp.com', 'https://soundcloud.com/b']);
  });

  it('reads [skip to: N] from the comment and keeps it out of the links', () => {
    const id = comm('Visit https://a.bandcamp.com [Skip To: 42.5]');
    expect(id.skip).toBe(42.5);
    expect(id.links.map((l) => l.url)).toEqual(['https://a.bandcamp.com']);
    expect(comm('[skip to: soon]').skip).toBeUndefined();
  });
});
