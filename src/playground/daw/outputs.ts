import type { Analysis, Trigger } from '../../audio/index';
import { hitGlow, hitsUpTo } from './draw';
import type { Dev } from './model';

export const OUTPUTS: { kind: Trigger['output']; type: 'gate' | 'cv' }[] = [
  { kind: 'burst', type: 'gate' },
  { kind: 'pulse', type: 'gate' },
  { kind: 'flash', type: 'gate' },
  { kind: 'flow', type: 'cv' },
  { kind: 'glow', type: 'cv' },
  { kind: 'hue', type: 'cv' },
  { kind: 'swell', type: 'cv' },
  { kind: 'cluster', type: 'cv' },
  { kind: 'density', type: 'cv' },
];

export interface Outputs {
  build(devs: Dev[]): void;
  live(t: number, A: Analysis, devs: Dev[]): void;
  measure(): void;
}

interface Slot {
  i: number;
  front: HTMLElement;
  back: HTMLElement;
  ring: HTMLElement | null;
  needle: number;
  vel: number;
  last: number;
  pk: number;
}

export const padJack = (devs: Pick<Dev, 't'>[], d: Pick<Dev, 't'>) =>
  `pad-${d.t.output}-${devs.filter((x) => x.t.output === d.t.output).indexOf(d)}`;

const jack = (j: string) => `<span class="jk" data-j="${j}"><i></i></span>`;
const lamp = (inner = '', num = '') =>
  `<span class="jl">${inner}<span class="cup"><span class="dome"><span class="glow"></span><span class="hot"></span>${num ? `<b>${num}</b>` : ''}</span></span></span>`;
const SCALE = 380;
const W = 11;
const ZETA = 0.8;

// a damped spring (semi-implicit Euler): the drum has mass, so it speeds up and slows down
export function drumStep(
  s: { needle: number; vel: number },
  target: number,
  dt: number,
) {
  s.vel += (W * W * (target - s.needle) - 2 * ZETA * W * s.vel) * dt;
  s.needle += s.vel * dt;
}

const DRUM = (() => {
  let ticks = '';
  for (let i = 0; i <= 20; i++) {
    const v = i / 20;
    const y = 66 + (1 - v) * SCALE;
    const major = i % 2 === 0;
    const red = v > 0.8 ? '#c0302a' : '#2a2a2a';
    ticks += `<line x1="9" x2="${major ? 24 : 17}" y1="${y}" y2="${y}" stroke="${red}" stroke-width="${major ? 1.3 : 0.8}"/>`;
    if (major)
      ticks += `<text x="28" y="${y + 3}" class="sn" fill="${red}">${i * 5}</text>`;
  }
  return `<svg class="drum" viewBox="0 0 66 132" aria-hidden="true"><rect width="66" height="132" rx="3" fill="#1d1e20"/><g clip-path="url(#dwin)"><rect x="7" y="7" width="52" height="118" fill="url(#cyl)"/><g class="nd" style="transform:translateY(-${SCALE}px)">${ticks}</g><rect x="7" y="7" width="52" height="118" fill="url(#drumshade)"/></g><line x1="4" x2="62" y1="66" y2="66" stroke="#d12a1f" stroke-width="1.2"/><path d="M0 62 L5 66 L0 70 Z" fill="#d12a1f"/><path d="M66 62 L61 66 L66 70 Z" fill="#d12a1f"/><rect x="7" y="7" width="52" height="118" fill="url(#glass)"/></svg>`;
})();

function box(kind: string, gate: boolean, n: number): string {
  const tp = gate ? 'GATE' : 'CV';
  if (!n)
    return `<div class="obox empty" data-out="${kind}" title="Nothing drives ${kind} yet: add a trigger and pick ${kind} as its output"><span class="k">${kind}</span><div class="orear"><div class="jacks">${jack(`pad-${kind}`)}</div></div></div>`;
  const ks = Array.from({ length: n }, (_, k) => k);
  // a CV output has one trigger, so its box has one tube
  const front = gate
    ? `<div class="lights">${ks.map((k) => (n > 1 ? lamp('', String(k + 1)) : lamp('<i class="ring"></i>'))).join('')}</div>`
    : '<div class="meter"></div><span class="val">0.00</span>';
  // a gate keeps each jack beside its lamp; a CV has its drum with the jack below
  const rear = gate
    ? `<div class="lamps">${ks.map((k) => `<div class="lr">${lamp('', n > 1 ? String(k + 1) : '')}${jack(`pad-${kind}-${k}`)}</div>`).join('')}</div>`
    : `${DRUM}<div class="jacks">${jack(`pad-${kind}-0`)}</div>`;
  return `<div class="obox ${gate ? 'ogate' : 'ocv'}" data-out="${kind}" style="--n:${kind.length}" role="button" aria-label="Jump to the ${kind} trigger"><span class="k">${kind} <em>${tp}</em></span><div class="ofront">${front}</div><div class="orear">${rear}</div></div>`;
}

// the arrangement of n lamps in a w x h cell that leaves them biggest
export function lampFit(
  n: number,
  w: number,
  h: number,
  gap = 6,
): { mode: 'row' | 'col' | 'tri'; s: number } {
  const opts: ['row' | 'col' | 'tri', number][] = [
    ['row', (w - gap * (n - 1)) / n],
    ['col', Math.min(w, (h - gap * (n - 1)) / n)],
  ];
  if (n === 3) opts.push(['tri', Math.min((w - gap) / 2, (h - gap) / 2)]);
  const [mode, s] = opts.reduce((a, b) => (b[1] > a[1] ? b : a));
  return { mode, s: Math.floor(s) };
}

export function createOutputs(
  el: HTMLElement,
  on: { jump(out: Trigger['output']): void },
): Outputs {
  el.innerHTML =
    '<div class="obus" title="What the mycelium receives: a lamp per gate trigger, one tube per CV output. Click an output to jump to its trigger."></div>';
  const bus = el.querySelector('.obus') as HTMLElement;
  let boxes: { val: HTMLElement | null; slots: Slot[] }[] = [];
  let then = 0;

  const target = (e: Event) =>
    (e.target as Element).closest<HTMLElement>('.obox[role=button]');
  bus.addEventListener('click', (e) => {
    const b = target(e);
    if (b) on.jump(b.dataset.out as Trigger['output']);
  });

  return {
    build(devs) {
      const per = OUTPUTS.map((o) => devs.filter((d) => d.t.output === o.kind));
      const cells = (gate: boolean) =>
        OUTPUTS.map((o, n) =>
          o.type === (gate ? 'gate' : 'cv')
            ? box(o.kind, gate, per[n].length)
            : '',
        ).join('');
      const ng = OUTPUTS.filter(
        (o, n) => o.type === 'gate' && per[n].length,
      ).length;
      // display: contents on the back also beats [hidden], so the empty gate slots stay there when no gate is used
      bus.innerHTML = `<div class="ogrp ogates" style="--ng:${ng}"${ng ? '' : ' hidden'}>${cells(true)}</div><div class="ogrp ocvs">${cells(false)}</div>`;
      boxes = OUTPUTS.map((o, n) => {
        const b = bus.querySelector(`[data-out="${o.kind}"]`) as HTMLElement;
        const fronts = b.querySelectorAll<HTMLElement>('.ofront .jl, .meter');
        const backs = b.querySelectorAll<HTMLElement>('.orear .jl, .nd');
        return {
          val: b.querySelector('.val'),
          slots: per[n].map((d, k) => ({
            i: d.i,
            front: fronts[k],
            back: backs[k],
            ring: b.querySelector('.ring'),
            needle: 0,
            vel: 0,
            last: -1,
            pk: 0,
          })),
        };
      });
      // the next frame takes the rest branch: drums snap to their value, not climb from 0
      then = 0;
      this.measure();
    },
    // the tube's gradient spans the whole tube
    measure() {
      for (const c of bus.querySelectorAll<HTMLElement>('.ogates .ogate')) {
        const L = c.querySelector<HTMLElement>('.lights');
        const n = L?.children.length ?? 0;
        if (!L || n < 2) continue;
        const k = (c.querySelector('.k') as HTMLElement).offsetHeight;
        const f = lampFit(n, c.clientWidth - 28, c.clientHeight - 16 - k - 10);
        L.className = `lights ${f.mode}`;
        L.style.setProperty('--ms', `${f.s}px`);
      }
      for (const m of bus.querySelectorAll<HTMLElement>('.meter')) {
        if (!m.clientHeight) continue;
        m.style.setProperty('--len', `${m.clientHeight}px`);
      }
    },
    live(t, A, devs) {
      const f = Math.max(0, Math.min(A.frames - 1, Math.floor(t / A.dt)));
      const now = performance.now();
      const dt = Math.max(0, (now - then) / 1000);
      // no frames for a while (paused, hidden): the drum stands at its value instead of resuming a stale swing
      const rest = dt > 0.1;
      then = now;
      for (const b of boxes) {
        for (const s of b.slots) {
          const r = devs[s.i]?.res;
          if (r?.hits) {
            let on = 0;
            let last = -9;
            for (let k = 0; k < r.hits.length && r.hits[k] <= t; k++) {
              const a = t - r.hits[k];
              last = r.hits[k];
              if (a < 1) on = Math.max(on, hitGlow(a));
            }
            const flicker =
              1 + 0.035 * Math.sin(t * 61 + s.i * 3.3) * Math.sin(t * 17);
            s.front.style.setProperty(
              '--on',
              Math.min(1, on * flicker).toFixed(3),
            );
            s.back.style.setProperty(
              '--on',
              hitsUpTo(r.hits, t, 0.09, 0.6).toFixed(3),
            );
            if (s.ring) {
              const p = Math.min(1, (t - last) / 0.5);
              s.ring.style.opacity = (0.8 * (1 - p)).toFixed(3);
              s.ring.style.transform = `scale(${(1 + p * 0.55).toFixed(3)})`;
            }
          } else if (r?.curve) {
            const v = r.curve[f];
            s.pk = Math.max(v, s.pk - 0.004);
            s.front.style.setProperty('--v', v.toFixed(3));
            s.front.style.setProperty('--pk', s.pk.toFixed(3));
            if (b.val) b.val.textContent = v.toFixed(2);
            if (rest) {
              s.needle = v;
              s.vel = 0;
            } else drumStep(s, v, dt);
            const y = Math.round((s.needle - 1) * SCALE * 4) / 4;
            if (y !== s.last) {
              s.last = y;
              s.back.style.transform = `translateY(${y}px)`;
            }
          }
        }
      }
    },
  };
}
