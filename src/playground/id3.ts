export interface ID3 {
  title?: string;
  artist?: string;
  album?: string;
  year?: string;
  track?: string;
  comment?: string;
  /** An object URL for the embedded picture. */
  cover?: string;
  /** Seconds to start playback at, from `[skip to: 42]` in the comment. */
  skip?: number;
  urls: string[];
  links: { url: string; label?: string }[];
}

export function readID3(buf: ArrayBuffer): ID3 {
  const b = new Uint8Array(buf);
  const out: ID3 = { urls: [], links: [] };
  if (b[0] !== 0x49 || b[1] !== 0x44 || b[2] !== 0x33) return out;
  const ver = b[3];
  const ss = (o: number) =>
    (b[o] << 21) | (b[o + 1] << 14) | (b[o + 2] << 7) | b[o + 3];
  const end = 10 + ss(6);
  const txt = (o: number, e: number, enc: number) => {
    const sl = b.subarray(o, e);
    if (enc === 0)
      return new TextDecoder('latin1').decode(sl).replace(/\0+$/, '');
    if (enc === 3)
      return new TextDecoder('utf-8').decode(sl).replace(/\0+$/, '');
    const be = enc === 2 || (sl[0] === 0xfe && sl[1] === 0xff);
    const skip = enc === 1 ? 2 : 0;
    return new TextDecoder(be ? 'utf-16be' : 'utf-16le')
      .decode(sl.subarray(skip))
      .replace(/\0+$/, '');
  };
  const term = (o: number, e: number, enc: number) => {
    if (enc === 0 || enc === 3) {
      while (o < e && b[o] !== 0) o++;
      return o;
    }
    while (o + 1 < e && (b[o] || b[o + 1])) o += 2;
    return o;
  };
  const nul = (enc: number) => (enc === 0 || enc === 3 ? 1 : 2);
  let o = 10;
  if (b[5] & 0x40)
    o +=
      ver === 4
        ? ss(10)
        : ((b[10] << 24) | (b[11] << 16) | (b[12] << 8) | b[13]) + 4;
  while (o + 10 < end) {
    const id = String.fromCharCode(b[o], b[o + 1], b[o + 2], b[o + 3]);
    if (!/^[A-Z0-9]{4}$/.test(id)) break;
    const size =
      ver === 4
        ? ss(o + 4)
        : ((b[o + 4] << 24) | (b[o + 5] << 16) | (b[o + 6] << 8) | b[o + 7]) >>>
          0;
    const d = o + 10;
    const e = d + size;
    if (size <= 0 || e > end) break; // a hostile size would loop forever
    const enc = b[d];
    if (id === 'TIT2') out.title = txt(d + 1, e, enc);
    else if (id === 'TPE1') out.artist = txt(d + 1, e, enc);
    else if (id === 'TALB') out.album = txt(d + 1, e, enc);
    else if (id === 'TYER' || id === 'TDRC')
      out.year = txt(d + 1, e, enc).slice(0, 4);
    else if (id === 'TRCK') out.track = txt(d + 1, e, enc);
    else if (id === 'COMM')
      out.comment = txt(term(d + 4, e, enc) + nul(enc), e, enc);
    else if (id === 'WXXX')
      out.urls.push(txt(term(d + 1, e, enc) + nul(enc), e, 0));
    else if (id[0] === 'W') out.urls.push(txt(d, e, 0));
    else if (id === 'APIC') {
      let p = d + 1;
      const m0 = p;
      while (b[p]) p++;
      const mime = txt(m0, p, 0) || 'image/jpeg';
      p += 2;
      p = term(p, e, enc) + nul(enc);
      out.cover ??= URL.createObjectURL(
        new Blob([b.slice(p, e)], { type: mime }),
      );
    }
    o = e;
  }
  const cm = out.comment || '';
  const sk = /\[\s*skip to\s*:\s*(\d+(?:\.\d+)?)\s*\]/i.exec(cm);
  if (sk) out.skip = Number(sk[1]);
  const links: ID3['links'] = [];
  const bare = (u: string) => u.replace(/[.,;)]+$/, '');
  // one pass keeps the comment's order, which the tagger chose; other [..] groups hide their URLs
  for (const m of cm.matchAll(
    /\[\s*([^\]:]+?)\s*:\s*(https?:\/\/[^\]\s]+)\s*\]|\[[^\]]*\]|https?:\/\/[^\s"'<>\]]+/g,
  )) {
    if (m[2]) links.push({ url: m[2], label: m[1] });
    else if (m[0][0] !== '[') {
      out.urls.push(m[0]);
      links.push({ url: bare(m[0]) });
    }
  }
  // the URL frames come after the comment's links
  for (const u of out.urls) links.push({ url: bare(u) });
  const seen = new Set<string>();
  out.links = links.filter((l) => !seen.has(l.url) && seen.add(l.url));
  return out;
}

/** A record seen from above, coloured from a hash of artist and title. */
export function fallbackCover(m: { artist?: string; title?: string }): string {
  let h = 2166136261;
  for (const ch of `${m.artist}\u0000${m.title}`) {
    h ^= ch.codePointAt(0) as number;
    h = Math.imul(h, 16777619) >>> 0;
  }
  const c = document.createElement('canvas');
  c.width = c.height = 240;
  const g = c.getContext('2d') as CanvasRenderingContext2D;
  const hue = h % 360;
  const hue2 = (hue + 40 + ((h >>> 9) % 80)) % 360;
  const bg = g.createLinearGradient(0, 0, 240, 240);
  bg.addColorStop(0, `hsl(${hue} 45% 22%)`);
  bg.addColorStop(1, `hsl(${hue2} 55% 12%)`);
  g.fillStyle = bg;
  g.fillRect(0, 0, 240, 240);
  for (let r = 112; r > 44; r -= 3) {
    g.strokeStyle = `rgba(255,255,255,${(0.025 + (0.03 * ((r * 7 + h) % 5)) / 5).toFixed(3)})`;
    g.lineWidth = 1;
    g.beginPath();
    g.arc(120, 120, r, 0, Math.PI * 2);
    g.stroke();
  }
  g.fillStyle = `hsl(${hue2} 60% 58%)`;
  g.beginPath();
  g.arc(120, 120, 40, 0, Math.PI * 2);
  g.fill();
  g.fillStyle = 'rgba(0,0,0,0.75)';
  g.beginPath();
  g.arc(120, 120, 4, 0, Math.PI * 2);
  g.fill();
  const ini =
    (m.artist || m.title || '?')
      .replace(/[^\p{L}\p{N}]/gu, '')
      .slice(0, 2)
      .toUpperCase() || '♪';
  g.fillStyle = 'rgba(0,0,0,0.7)';
  g.font = '700 22px system-ui, sans-serif';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText(ini, 120, 106);
  return c.toDataURL('image/png');
}
