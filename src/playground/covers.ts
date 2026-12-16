import { type ID3, readID3 } from './id3';

const cache = new Map<string, Promise<ID3 | null>>();

/** The track's ID3 tag, or null; fetched once per URL. */
export function trackTags(url: string): Promise<ID3 | null> {
  let p = cache.get(url);
  if (!p) {
    p = load(url).catch(() => null);
    cache.set(url, p);
  }
  return p;
}

async function load(url: string) {
  const get = async (end: number) => {
    const r = await fetch(url, { headers: { Range: `bytes=0-${end}` } });
    return r.ok
      ? { whole: r.status !== 206, buf: await r.arrayBuffer() }
      : null;
  };
  let r = await get(9);
  const b = r && new Uint8Array(r.buf);
  if (!r || !b || b[0] !== 0x49 || b[1] !== 0x44 || b[2] !== 0x33) return null;
  if (!r.whole)
    r = await get(10 + ((b[6] << 21) | (b[7] << 14) | (b[8] << 7) | b[9]));
  return r ? readID3(r.buf) : null;
}
