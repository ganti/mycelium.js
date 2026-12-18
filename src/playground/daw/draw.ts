import type { Analysis, SignalWindow } from '../../audio/index';
import type { Dev, Sig } from './model';

export interface Lane {
  view: [number, number];
  colors: Record<string, string>;
}
type Size = (
  cv: HTMLCanvasElement,
) => readonly [CanvasRenderingContext2D, number, number] | null;
export type LaneSpec =
  | { kind: 'beats'; bg: 'wave' | 'spec' }
  | { kind: 'sig'; sig: Sig; win: SignalWindow; devs: Dev[] }
  | { kind: 'dev'; dev: Dev; open?: boolean };

export function sizeCv(cv: HTMLCanvasElement) {
  const r = cv.getBoundingClientRect();
  const d = devicePixelRatio;
  cv.width = Math.round(r.width * d);
  cv.height = Math.round(r.height * d);
  const g = cv.getContext('2d');
  g?.setTransform(d, 0, 0, d, 0, 0);
  return g ? ([g, r.width, r.height] as const) : null;
}

const MAG = (() => {
  const s = [
    [14, 13, 12],
    [60, 20, 70],
    [150, 40, 90],
    [235, 95, 70],
    [252, 200, 120],
    [252, 250, 220],
  ];
  const out: string[] = [];
  for (let i = 0; i < 256; i++) {
    const p = (i / 255) * 5;
    const k = Math.min(4, Math.floor(p));
    const f = p - k;
    const [a, b] = [s[k], s[k + 1]];
    out.push(
      `rgb(${(a[0] + (b[0] - a[0]) * f) | 0},${(a[1] + (b[1] - a[1]) * f) | 0},${(a[2] + (b[2] - a[2]) * f) | 0})`,
    );
  }
  return out;
})();

const GATE = '#f2c84a';
const CV = '#62c9f2';
export const fmtHz = (f: number) =>
  f >= 1000
    ? `${(f / 1000).toFixed(f >= 10000 ? 0 : 1)} kHz`
    : `${Math.round(f)} Hz`;

// inside the arc: the 40-unit box has no room outside it
const mark = (f: number) => {
  const g = ((-135 + 270 * f - 90) * Math.PI) / 180;
  const p = (r: number) => `${20 + r * Math.cos(g)} ${20 + r * Math.sin(g)}`;
  return `<path class="mk" d="M ${p(12.5)} L ${p(15.5)}" stroke="rgba(255,255,255,0.45)" stroke-width="1.2"/>`;
};

export function korg(
  f: number,
  size: number,
  ring: boolean,
  col = '#7ee0a1',
  marks: readonly number[] = [],
) {
  const a = -135 + 270 * f;
  const rad = (g: number) => ((g - 90) * Math.PI) / 180;
  const P = (g: number) =>
    `${20 + 18 * Math.cos(rad(g))} ${20 + 18 * Math.sin(rad(g))}`;
  const arc = (from: number, to: number, c: string) =>
    `<path d="M ${P(from)} A 18 18 0 ${to - from > 180 ? 1 : 0} 1 ${P(to)}" stroke="${c}" stroke-width="3.2" fill="none" stroke-linecap="round"/>`;
  return `<span class="kk" style="--s:${size}px;--a:${a.toFixed(1)}deg">${ring ? `<svg viewBox="0 0 40 40">${arc(-135, 135, 'rgba(255,255,255,0.10)')}${f > 0.001 ? arc(-135, a, col) : ''}${marks.map(mark).join('')}</svg>` : ''}<span class="kb"></span><span class="kc"></span></span>`;
}
export const XR = [
  [40, 640],
  [800, 16000],
];
const XLAB = [
  [40, 80, 150, 300, 640],
  [800, 1500, 3000, 6000, 16000],
];
export const xFrac = (i: number, f: number) =>
  Math.log(f / XR[i][0]) / Math.log(XR[i][1] / XR[i][0]);
/** today's crossover limits: each split in its range, 1.6× apart, snapped to 5 Hz (50 Hz above 1 kHz) */
export function xoSet(xo: [number, number], i: number, f0: number) {
  let f = i === 0 ? Math.min(f0, xo[1] / 1.6) : Math.max(f0, xo[0] * 1.6);
  f = Math.max(XR[i][0], Math.min(XR[i][1], f));
  const s = f > 1000 ? 50 : 5;
  const out: [number, number] = [xo[0], xo[1]];
  out[i] = Math.round(f / s) * s;
  return out;
}
export function vKnob(i: number, xo: number) {
  let o = '<div class="vkface"><svg viewBox="0 0 100 100" class="vks">';
  for (let k = 0; k <= 20; k++) {
    const a = ((-135 + 13.5 * k) * Math.PI) / 180;
    const r2 = k % 5 ? 36 : 39;
    o += `<line x1="${50 + 33 * Math.sin(a)}" y1="${50 - 33 * Math.cos(a)}" x2="${50 + r2 * Math.sin(a)}" y2="${50 - r2 * Math.cos(a)}" stroke="#f4f1e8" stroke-width="${k % 5 ? 0.8 : 1.4}"/>`;
  }
  XLAB[i].forEach((v, k) => {
    const a = ((-135 + 67.5 * k) * Math.PI) / 180;
    o += `<text x="${50 + 46 * Math.sin(a)}" y="${53 - 46 * Math.cos(a)}" text-anchor="middle" class="vkl">${v >= 1000 ? `${v / 1000}k` : v}</text>`;
  });
  return `${o}</svg>${korg(xFrac(i, xo), 50, false)}</div>`;
}
export const hitsUpTo = (
  hits: ArrayLike<number> | undefined,
  t: number,
  tau: number,
  win: number,
) => {
  let f = 0;
  if (hits)
    for (let k = 0; k < hits.length && hits[k] <= t; k++)
      if (t - hits[k] < win) f = Math.max(f, Math.exp(-(t - hits[k]) / tau));
  return f;
};
const LIT = 1 - Math.exp(-0.07 / 0.025);
/** a gate lamp's glow `a` seconds after a hit: a filament heats fast and cools slowly (25 ms attack, lit 70 ms, 220 ms release) */
export const hitGlow = (a: number) =>
  a < 0.07 ? 1 - Math.exp(-a / 0.025) : LIT * Math.exp(-(a - 0.07) / 0.22);
export function drawLane(
  lane: Lane,
  A: Analysis,
  cv: HTMLCanvasElement,
  size: Size,
  spec: LaneSpec,
): void {
  const s0 = size(cv);
  if (!s0) return;
  const [g, w, h] = s0;
  const { view } = lane;
  const fr = (t: number) =>
    Math.max(0, Math.min(A.frames - 1, Math.floor(t / A.dt)));
  const t2x = (t: number) => ((t - view[0]) / (view[1] - view[0])) * w;
  const x2t = (x: number) => view[0] + (x / w) * (view[1] - view[0]);
  const arrMax = (a: ArrayLike<number>, t0: number, t1: number) => {
    const i0 = fr(t0);
    const i1 = Math.max(i0, fr(t1));
    let m = -1e9;
    for (let i = i0; i <= i1; i++) if (a[i] > m) m = a[i];
    return m;
  };
  const dt = (view[1] - view[0]) / w;
  const top = 4;
  const Y = (v: number) => h - 3 - v * (h - 3 - top);
  const curve = (a: ArrayLike<number>, col: string, map = (v: number) => v) => {
    const pts: number[] = [];
    for (let x = 0; x <= w; x++) pts.push(map(arrMax(a, x2t(x), x2t(x + 1))));
    const grd = g.createLinearGradient(0, 0, 0, h);
    grd.addColorStop(0, `${col}40`);
    grd.addColorStop(1, `${col}00`);
    g.fillStyle = grd;
    g.beginPath();
    g.moveTo(0, h);
    pts.forEach((v, x) => {
      g.lineTo(x, Y(v));
    });
    g.lineTo(w, h);
    g.fill();
    g.strokeStyle = col;
    g.lineWidth = 1.4;
    g.beginPath();
    pts.forEach((v, x) => {
      if (x) g.lineTo(x, Y(v));
      else g.moveTo(x, Y(v));
    });
    g.stroke();
  };
  const hits = (hs: ArrayLike<number>, open = false) => {
    // folded: the lamp-sized dot; open: a quiet marker line
    const r = 3.5;
    g.fillStyle = GATE;
    g.beginPath();
    for (let k = 0; k < hs.length; k++) {
      const x = t2x(hs[k]);
      if (x < -r || x > w + r) continue;
      if (open) {
        g.rect(x - 0.6, 2, 1.2, h - 4);
        continue;
      }
      g.moveTo(x + r, h / 2);
      g.arc(x, h / 2, r, 0, 2 * Math.PI);
    }
    g.fill();
  };
  const output = (d: Dev, open?: boolean) => {
    if (d.res?.hits) hits(d.res.hits, open);
    else if (d.res?.curve) curve(d.res.curve, CV);
  };
  g.clearRect(0, 0, w, h);

  if (spec.kind === 'beats') {
    const B = A.specMean.length;
    if (spec.bg === 'spec') {
      const bh = h / B;
      for (let x = 0; x < w; x += 2) {
        const i0 = fr(x2t(x));
        const i1 = Math.max(i0, fr(x2t(x + 2)));
        for (let b = 0; b < B; b++) {
          let m = 0;
          for (let i = i0; i <= i1; i++) {
            const v = A.spec[i * B + b];
            if (v > m) m = v;
          }
          g.fillStyle = MAG[(Math.min(1, m) * 255) | 0];
          g.fillRect(x, h - (b + 1) * bh, 2, bh + 0.6);
        }
      }
    } else if (spec.bg === 'wave') {
      const m0 = h / 2;
      const sc = m0 - 4;
      for (let x = 0; x < w; x++) {
        const i0 = fr(x2t(x));
        const i1 = Math.max(i0, fr(x2t(x + 1)));
        let mn = 0;
        let mx = 0;
        let q = 0;
        for (let i = i0; i <= i1; i++) {
          mn = Math.min(mn, A.waveMin[i]);
          mx = Math.max(mx, A.waveMax[i]);
          q = Math.max(q, A.waveRms[i]);
        }
        g.fillStyle = '#6f8396';
        g.fillRect(x, m0 - mx * sc, 1, (mx - mn) * sc);
        g.fillStyle = '#c9d8e6';
        g.fillRect(x, m0 - q * sc, 1, 2 * q * sc);
      }
    }
    // bars strong, beats light, with a small tick strip at the top
    g.fillStyle = 'rgba(11,10,9,0.55)';
    g.fillRect(0, 0, w, 12);
    A.beats.forEach((b, i) => {
      const x = t2x(b);
      if (x < -2 || x > w + 2) return;
      const bar = i % 4 === 0;
      g.fillStyle = bar ? 'rgba(240,181,74,0.95)' : 'rgba(240,181,74,0.55)';
      g.fillRect(Math.round(x), bar ? 1 : 4, dt < 0.1 ? 2 : 1, bar ? 10 : 7);
      g.fillStyle = bar ? 'rgba(255,255,255,0.32)' : 'rgba(255,255,255,0.12)';
      if (bar || dt < 0.06) g.fillRect(Math.round(x), 12, 1, h - 12);
    });
    return;
  }

  g.fillStyle = 'rgba(255,255,255,0.05)';
  for (let i = 0; i < A.beats.length; i += 4) {
    const x = t2x(A.beats[i]);
    if (x >= 0 && x <= w) g.fillRect(x, 0, 1, h);
  }

  if (spec.kind === 'dev') {
    output(spec.dev, spec.open);
    return;
  }

  const { sig: s, devs, win } = spec;
  const col = lane.colors[s.id] || lane.colors[s.fam] || '#df8a78';
  // the lane shows the signal through the instrument's window, which is what thresholds compare against
  const wv = (v: number) =>
    Math.max(0, Math.min(1, (v - win[0]) / Math.max(0.01, win[1] - win[0])));
  if (s.kind === 'onsets') {
    g.fillStyle = col;
    for (let k = 0; k < A.onsets.length; k++) {
      const x = t2x(A.onsets[k]);
      if (x < -2 || x > w + 2) continue;
      const v = wv(A.onsetStrength[k]);
      g.globalAlpha = 0.45 + 0.55 * v;
      g.fillRect(Math.round(x), Y(v), dt < 0.1 ? 2 : 1, Y(0) - Y(v));
    }
    g.globalAlpha = 1;
  } else curve(A[s.id as 'loud'], col, wv);
  g.strokeStyle = 'rgba(255,255,255,0.4)';
  g.setLineDash([4, 4]);
  for (const d of devs)
    if (d.t.rule === 'cross' || d.t.rule === 'onset') {
      g.beginPath();
      g.moveTo(0, Y(d.t.thr));
      g.lineTo(w, Y(d.t.thr));
      g.stroke();
    }
  g.setLineDash([]);
}

// shortcut: a few verlet ropes redrawn as SVG every frame on the back only; fine for a dozen cables
const RN = 24;
type Pt = { x: number; y: number; px: number; py: number };
export type Ropes = Map<string, { seg: number; P: Pt[] }>;
type XY = [number, number];
type Grab = {
  r: { P: { x: number; y: number }[] };
  k: number;
  x: number;
  y: number;
};

function simRope(
  r: { seg: number; P: Pt[] },
  p: XY,
  q: XY,
  damp: number,
  grab: Grab | null,
) {
  const P = r.P;
  for (let k = 1; k < RN - 1; k++) {
    const o = P[k];
    const vx = (o.x - o.px) * damp;
    const vy = (o.y - o.py) * damp;
    o.px = o.x;
    o.py = o.y;
    o.x += vx;
    o.y += vy + 0.45;
  }
  const g = grab && grab.r === r ? grab : null;
  for (let it = 0; it < 48; it++) {
    P[0].x = p[0];
    P[0].y = p[1];
    P[RN - 1].x = q[0];
    P[RN - 1].y = q[1];
    if (g) {
      P[g.k].x = g.x;
      P[g.k].y = g.y;
    }
    for (let k = 0; k < RN - 1; k++) {
      const a = P[k];
      const b = P[k + 1];
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const d = Math.hypot(dx, dy) || 1e-6;
      const f = (d - r.seg) / d;
      const wa = k === 0 ? 0 : 0.5;
      const wb = k + 1 === RN - 1 ? 0 : 0.5;
      const sum = wa + wb || 1;
      a.x += dx * f * (wa / sum);
      a.y += dy * f * (wa / sum);
      b.x -= dx * f * (wb / sum);
      b.y -= dy * f * (wb / sum);
    }
    // stiffness: points two apart resist folding, so the cable bends in wide arcs instead of kinks
    for (let k = 0; k < RN - 2; k++) {
      const a = P[k];
      const c = P[k + 2];
      const dx = c.x - a.x;
      const dy = c.y - a.y;
      const d = Math.hypot(dx, dy) || 1e-6;
      const rest = r.seg * 1.85;
      if (d >= rest) continue;
      const f = ((d - rest) / d) * 0.3;
      const wa = k === 0 ? 0 : 0.5;
      const wc = k + 2 === RN - 1 ? 0 : 0.5;
      const sum = wa + wc || 1;
      a.x += dx * f * (wa / sum);
      a.y += dy * f * (wa / sum);
      c.x -= dx * f * (wc / sum);
      c.y -= dy * f * (wc / sum);
    }
  }
}

/** One step of every cable; returns the SVG to draw. */
export function ropeStep(
  ropes: Ropes,
  list: [string, XY | null, XY | null, string, number][],
  grab: Grab | null,
): string {
  const seen = new Set<string>();
  let out = '';
  for (const [id, p, q, col, slack] of list) {
    if (!p || !q) continue;
    seen.add(id);
    const dist = Math.hypot(q[0] - p[0], q[1] - p[1]);
    const lean = Math.abs(q[0] - p[0]) / (dist || 1);
    const target = (dist * 1.05 + slack * (0.25 + 0.5 * lean)) / (RN - 1);
    let r = ropes.get(id);
    if (!r) {
      r = { seg: target, P: [] };
      for (let k = 0; k < RN; k++) {
        const t = k / (RN - 1);
        const x = p[0] + (q[0] - p[0]) * t;
        const y =
          p[1] +
          (q[1] - p[1]) * t +
          Math.sin(Math.PI * t) * (slack * 0.6 + dist * 0.12) * lean;
        r.P.push({ x, y, px: x, py: y });
      }
      ropes.set(id, r);
      // mostly settled before the first draw, so a fresh cable sways gently instead of whipping in
      for (let w = 0; w < 25; w++) simRope(r, p, q, 0.5, null);
      for (const o of r.P) {
        o.px = o.x;
        o.py = o.y;
      }
    }
    r.seg += (target - r.seg) * 0.15;
    simRope(r, p, q, 0.9, grab);
    const P = r.P;
    P[0].x = p[0];
    P[0].y = p[1];
    P[RN - 1].x = q[0];
    P[RN - 1].y = q[1];
    const n = (v: number) => v.toFixed(1);
    let d = `M ${n(P[0].x)} ${n(P[0].y)}`;
    for (let k = 1; k < RN - 1; k++)
      d += ` Q ${n(P[k].x)} ${n(P[k].y)} ${n((P[k].x + P[k + 1].x) / 2)} ${n((P[k].y + P[k + 1].y) / 2)}`;
    d += ` L ${n(q[0])} ${n(q[1])}`;
    out += `<path d="${d}" stroke="rgba(0,0,0,0.5)" stroke-width="10" fill="none" stroke-linecap="round" transform="translate(3 6)" opacity="0.55"/><path d="${d}" stroke="rgba(0,0,0,0.55)" stroke-width="8.5" fill="none" stroke-linecap="round"/><path d="${d}" stroke="${col}" stroke-width="6.5" fill="none" stroke-linecap="round"/><path d="${d}" stroke="rgba(255,255,255,0.45)" stroke-width="1.6" fill="none" stroke-linecap="round" transform="translate(-1.2 -1.6)"/>`;
    for (const [x, y] of [p, q])
      out += `<circle cx="${x}" cy="${y}" r="9" fill="url(#plug)" stroke="rgba(0,0,0,0.6)"/><circle cx="${x}" cy="${y}" r="5.5" fill="${col}" stroke="rgba(0,0,0,0.45)"/><circle cx="${x - 1.8}" cy="${y - 1.8}" r="1.8" fill="rgba(255,255,255,0.6)"/>`;
  }
  for (const k of ropes.keys()) if (!seen.has(k)) ropes.delete(k);
  return out;
}
