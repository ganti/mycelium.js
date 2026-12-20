import type {
  Analysis,
  MusicConfig,
  SignalWindow,
  Source,
  Trigger,
} from '../../audio/index';
import { MAX_PER_OUTPUT } from '../../audio/index';
import {
  drawLane,
  fmtHz,
  hitGlow,
  hitsUpTo,
  korg,
  type Lane,
  type LaneSpec,
  sizeCv,
  xoSet,
} from './draw';
import {
  BLANK,
  type Dev,
  f2,
  RULES,
  ruleText,
  SIGNALS,
  type Sig,
  swapOutput,
} from './model';
import { OUTPUTS } from './outputs';

export interface FrontCtx {
  cfg(): MusicConfig;
  set(c: Partial<MusicConfig>): void;
  analysis(): Analysis | null;
  devs(): Dev[];
  view(): [number, number];
  seek(t: number): void;
  colors: Record<string, string>;
}
export interface Front {
  el: HTMLElement;
  build(): void;
  /** repaints what follows the config: knobs, rule text, crossover */
  sync(): void;
  draw(): void;
  live(t: number, playing: boolean): void;
  jump(out: Trigger['output']): void;
  closeMenus(): boolean;
}

type Bg = 'wave' | 'spec';
// badge, caption
const INST: Record<Source, [string, string]> = {
  beats: ['BT-1', 'Beat tracker'],
  onsets: ['ON-2', 'Signal processor'],
  loud: ['LD-3', 'Signal processor'],
  bright: ['BR-4', 'Signal processor'],
  flux: ['CH-5', 'Spectral flux'],
  low: ['XO-L', ''],
  mid: ['XO-M', ''],
  high: ['XO-H', ''],
};
const ORDER: Source[] = ['beats', 'onsets', 'loud', 'bright', 'flux'];
const BANDS = ['low', 'mid', 'high'] as const;
const BAND_COL: Record<string, string> = {
  low: '#c4593f',
  mid: '#c0922c',
  high: '#3f86c0',
};
const sigById = (id: Source) => SIGNALS.find((s) => s.id === id) as Sig;
const pct = (f: number) => `${((Math.log10(f / 20) / 3) * 100).toFixed(2)}%`;
// the face column ends where the player does, so every lane starts under the strip
const grid = (depth: number) =>
  `grid-template-columns:calc(var(--hw) - ${16 + 18 * depth}px) 1fr`;
// every lane ends at the same x whatever its nesting, so all lanes share one time axis
const screen = (depth: number, k: number, pulse = false) =>
  `<div class="lane" style="padding-right:${10 - 4 * depth}px"><div class="screen"><canvas data-l="${k}"></canvas>${pulse ? '<i class="hp" hidden></i>' : ''}<i class="ph"></i></div></div>`;

/** Integer value after dragging u turns (up positive) from v0; each multiple of marks takes 3 travel units, others 1. */
export function detentDrag(
  v0: number,
  u: number,
  min: number,
  max: number,
  marks: number,
): number {
  const w = (v: number) => (v % marks === 0 ? 3 : 1);
  let total = 0;
  let before = 0;
  const s = Math.max(min, Math.min(max, Math.round(v0)));
  for (let v = min; v <= max; v++) {
    if (v === s) before = total;
    total += w(v);
  }
  const p = Math.max(0, before + w(s) / 2 + u * total);
  let acc = 0;
  for (let v = min; v < max; v++) {
    acc += w(v);
    if (p < acc) return v;
  }
  return max;
}

/** A drag-up/down knob in today's korg style. */
export function knob(
  k: HTMLElement,
  label: string,
  [min, max, step, marks]: [number, number, number, number?],
  fmt: (v: number) => string,
  get: () => number,
  put: (v: number) => void,
  size = 42,
): () => void {
  k.classList.add('knob');
  k.title = `${label}: drag up or down (shift = fine)`;
  const ticks: number[] = [];
  if (marks)
    for (let m = Math.ceil(min / marks) * marks; m <= max; m += marks)
      ticks.push((m - min) / (max - min));
  const paint = () => {
    const v = get();
    k.innerHTML = `${korg(Math.max(0, Math.min(1, (v - min) / (max - min))), size, true, undefined, ticks)}<span class="kl">${label}</span><span class="kv">${fmt(v)}</span>`;
  };
  paint();
  k.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    k.setPointerCapture?.(e.pointerId);
    k.classList.add('drag');
    const y0 = e.clientY;
    const v0 = Math.max(min, Math.min(max, get()));
    const mv = (ev: PointerEvent) => {
      const u = ((y0 - ev.clientY) / 150) * (ev.shiftKey ? 0.2 : 1);
      const v = marks
        ? detentDrag(v0, u, min, max, marks)
        : Math.round(
            Math.max(min, Math.min(max, v0 + u * (max - min))) / step,
          ) * step;
      if (v === get()) return;
      put(v);
      paint();
    };
    const up = () => {
      k.classList.remove('drag');
      k.removeEventListener('pointermove', mv);
      k.removeEventListener('pointerup', up);
      k.removeEventListener('pointercancel', up);
    };
    k.addEventListener('pointermove', mv);
    k.addEventListener('pointerup', up);
    k.addEventListener('pointercancel', up);
  });
  return paint;
}

const COUNT_MS = 1400;
// the tubes settle left to right, each cycling its cathodes until then
const SETTLE = [0.6, 0.8, 1];
const CYCLE_MS = 45;
const tube = () =>
  `<span class="tube">${[0, 1, 2, 3, 4, 5, 6, 7, 8, 9].map((d) => `<i>${d}</i>`).join('')}</span>`;
const bpmOf = (a: Analysis | null) =>
  a ? Math.max(0, Math.min(999, Math.round(a.bpm))) : 0;
const bpmLabel = (a: Analysis | null) =>
  !a ? 'No BPM yet' : a.bpm ? `${bpmOf(a)} BPM` : 'No steady beat';
const bpmTubes = (a: Analysis | null) =>
  `<div class="bpm idle" role="img" title="${bpmLabel(a)}" aria-label="${bpmLabel(a)}">${tube() + tube() + tube()}<small>BPM</small><span class="dots"><i></i><i></i><i></i><i></i></span></div>`;

export function createFront(ctx: FrontCtx): Front {
  const el = document.createElement('div');
  el.className = 'front';
  let open = -1;
  let mods: {
    d: Dev;
    vert: HTMLElement;
    rule: HTMLElement;
    hp: HTMLElement | null;
  }[] = [];
  let bg: Bg = 'spec';
  let lastT = 0;
  let lastPlaying = false;
  // the count-up is timed by the wall clock, so a seek never restarts it
  let countAt = -1;
  let countDone = false;
  let countedFor: Analysis | null = null;
  let openedFor: Analysis | null = null;
  let cells: Element[][] = [];
  let bpmBox: Element | null = null;
  const written = new Float64Array(6);
  const lane: Lane = { view: ctx.view(), colors: ctx.colors };
  type LaneRef = { src?: Source; spec: () => LaneSpec };
  let lanes: (LaneRef & { cv: HTMLCanvasElement })[] = [];
  let phs: HTMLElement[] = [];
  let paints: (() => void)[] = [];
  let ruler: HTMLCanvasElement | null = null;
  const win = (id: Source): SignalWindow => ctx.cfg().windows[id] ?? [0, 1];
  const bandText = (id: string) => {
    const [a, b] = ctx.cfg().crossover;
    const [lo, hi] = (
      { low: [20, a], mid: [a, b], high: [b, 20000] } as Record<
        string,
        number[]
      >
    )[id].map(fmtHz);
    // "20–150 Hz": the unit once when both ends share it
    return `${lo.split(' ')[1] === hi.split(' ')[1] ? lo.split(' ')[0] : lo}–${hi}`;
  };

  let menu: { el: HTMLElement; btn: HTMLElement } | null = null;
  function closeMenus() {
    if (!menu) return false;
    menu.btn.setAttribute('aria-expanded', 'false');
    const had = menu.el.contains(document.activeElement);
    menu.el.remove();
    if (had) menu.btn.focus();
    menu = null;
    return true;
  }
  addEventListener('pointerdown', (e) => {
    const t = e.target as Node;
    if (menu && !menu.el.contains(t) && !menu.btn.contains(t)) closeMenus();
  });
  const used = (out: string) =>
    ctx.cfg().triggers.filter((t) => t.output === out).length;
  function openMenu(btn: HTMLElement, cls: string, html: string) {
    const again = menu?.btn === btn;
    closeMenus();
    if (again) return null;
    const m = document.createElement('div');
    m.className = cls;
    m.setAttribute('role', 'menu');
    m.innerHTML = html;
    const r = btn.getBoundingClientRect();
    const f = el.getBoundingClientRect();
    m.style.left = `${r.left - f.left}px`;
    m.style.top = `${r.bottom - f.top + 6}px`;
    el.append(m);
    btn.setAttribute('aria-expanded', 'true');
    menu = { el: m, btn };
    m.querySelector<HTMLElement>('button:not([disabled])')?.focus();
    return m;
  }
  function addMenu(btn: HTMLElement, s: Sig) {
    const m = openMenu(
      btn,
      'omenu amenu',
      `<div class="hd">ADD TO ${s.name.toUpperCase()}</div>${s.adds
        .map((r) => {
          const type = RULES[r].type;
          const max = MAX_PER_OUTPUT[type];
          return `<div class="grp${type === 'cv' ? ' cv' : ''}"><span class="gk">${type.toUpperCase()}</span><em>${RULES[r].label}</em></div>${OUTPUTS.filter(
            (o) => o.type === type,
          )
            .map((o) => {
              const n = used(o.kind);
              const full = n >= max;
              return `<button tabindex="-1" role="menuitem" class="it${full ? ' full' : ''}" data-r="${r}" data-o="${o.kind}"${full ? ' disabled' : ''}>${o.kind.toUpperCase()} <small>${full ? (type === 'cv' ? 'taken' : `${n}/${max} · full`) : `${n}/${max}`}</small></button>`;
            })
            .join('')}`;
        })
        .join('<div class="sep"></div>')}`,
    );
    if (!m) return;
    for (const b of m.querySelectorAll<HTMLButtonElement>('[data-o]'))
      b.onclick = () => {
        closeMenus();
        ctx.set({
          triggers: [
            ...ctx.cfg().triggers,
            { source: s.id, rule: b.dataset.r, output: b.dataset.o } as Trigger,
          ],
        });
      };
  }
  const triggersWith = (i: number, t: Trigger) => {
    const ts = ctx.cfg().triggers.slice();
    ts[i] = t;
    return ts;
  };
  function pickMenu(btn: HTMLElement, d: Dev) {
    const m = openMenu(
      btn,
      `omenu ${d.type}m`,
      `<div class="hd">${d.type.toUpperCase()} OUTPUTS</div>${OUTPUTS.filter(
        (o) => o.type === d.type,
      )
        .map((o) => {
          const n = used(o.kind);
          const cur = o.kind === d.t.output;
          const max = MAX_PER_OUTPUT[d.type];
          // a taken CV output is traded, so only a full gate output is closed
          const full = !cur && d.type === 'gate' && n >= max;
          const swap = !cur && d.type === 'cv' && n >= max;
          return `<button tabindex="-1" role="menuitem" class="it${cur ? ' cur' : full ? ' full' : ''}" data-o="${o.kind}"${full ? ' aria-disabled="true" title="This output is full"' : swap ? ' title="Trades outputs with the trigger on it"' : ''}>${o.kind.toUpperCase()} <small>${swap ? 'swap' : `${n}/${max}`}</small></button>`;
        })
        .join('')}`,
    );
    if (!m) return;
    for (const b of m.querySelectorAll<HTMLElement>('[data-o]'))
      b.onclick = () => {
        if (b.getAttribute('aria-disabled')) return;
        closeMenus();
        const output = b.dataset.o as Trigger['output'];
        if (output !== ctx.cfg().triggers[d.i].output)
          ctx.set({ triggers: swapOutput(ctx.cfg().triggers, d.i, output) });
      };
  }
  function remove(i: number) {
    closeMenus();
    open = open === i ? -1 : open > i ? open - 1 : open;
    ctx.set({ triggers: ctx.cfg().triggers.filter((_, j) => j !== i) });
  }

  function build() {
    closeMenus();
    written.fill(NaN);
    const devs = ctx.devs();
    const a = ctx.analysis();
    if (a && a !== openedFor) {
      const top = [...ORDER, ...BANDS]
        .map((id) => devs.find((d) => d.t.source === id))
        .find(Boolean);
      if (top) {
        open = top.i;
        openedFor = a;
      }
    }
    lane.colors = { ...ctx.colors, ...BAND_COL };
    const specs: LaneRef[] = [];
    const tmod = (d: Dev, depth: number) => {
      const mini = d.i !== open;
      const k =
        specs.push({ spec: () => ({ kind: 'dev', dev: d, open: !mini }) }) - 1;
      const kind = d.type === 'gate' ? 'Gate' : 'CV';
      const name = `<div class="tname"><button tabindex="-1" class="pick" aria-haspopup="menu" aria-expanded="false" title="Change the output">${d.t.output.toUpperCase()}</button><span class="rule"></span><button tabindex="-1" class="rm" title="Remove this trigger" aria-label="Remove this trigger">×</button></div>`;
      return `<div class="fu tmod ${d.type}mod${mini ? ' mini' : ''}" data-i="${d.i}" style="min-height:${mini ? 46 : d.type === 'cv' ? 112 : 104}px;${grid(depth)}"><div class="face tface"><div class="vert">${d.type === 'cv' ? '<i></i>' : ''}<span>${mini ? kind : `${kind} trigger`}</span></div><div class="tbody">${name}${mini ? '' : '<div class="row"></div>'}</div></div>${screen(depth, k, d.type === 'gate')}</div>`;
    };
    const inst = (id: Source, depth: number) => {
      const s = sigById(id);
      const ds = devs.filter((d) => d.t.source === id);
      const band = BAND_COL[id];
      const name = `<span class="nm"${band ? ` style="color:${band}"` : ''}>${band ? s.name.toUpperCase() : s.name}</span><span class="badge"${band ? ` style="background:${band}"` : ''}>${INST[id][0]}</span>`;
      const k =
        specs.push({
          src: id,
          spec: () =>
            id === 'beats'
              ? { kind: 'beats', bg }
              : { kind: 'sig', sig: s, win: win(id), devs: ds },
        }) - 1;
      const beats = id === 'beats';
      const kn = beats
        ? `<div class="row bpmcol">${bpmTubes(a)}<span class="sw">${(['wave', 'spec'] as const).map((b) => `<button tabindex="-1" data-bg="${b}" aria-pressed="${b === bg}">${b.toUpperCase()}</button>`).join('')}</span></div>`
        : '<div class="row"><div data-k="lo"></div><div data-k="hi"></div></div>';
      return `<div class="chassis inst" data-src="${id}"><div class="fu" style="height:96px;${grid(depth)}"><div class="face iface"><div class="ttl">${name}</div><span class="cap">${band ? bandText(id) : INST[id][1]}</span><div class="ttl addw"><button tabindex="-1" class="addt" aria-haspopup="menu" aria-expanded="false" title="Add a trigger to ${s.name}">+ TRIGGER</button></div>${kn}</div>${screen(depth, k)}</div>${ds.map((d) => tmod(d, depth + 1)).join('')}</div>`;
    };
    const ticks = [20, 50, 100, 200, 500, 1000, 2000, 5000, 10000, 20000]
      .map(
        (f) =>
          `<span style="left:${pct(f)}">${f >= 1000 ? `${f / 1000}k` : f}</span>`,
      )
      .join('');
    const units = ORDER.map((id) => inst(id, 0)).join(
      '<div class="gapu"></div>',
    );
    const xo = `<div class="xo"><div class="fu xorow" style="height:96px;${grid(0)}"><div class="face xface"><div class="ttl"><span class="nm">Crossover</span><span class="badge">XO-3</span></div><span class="cap">Splits into 3 bands</span></div><div class="xl"><div class="scale"><div class="ticks">${ticks}</div><div class="track">${BANDS.map((b) => `<i style="background:${BAND_COL[b]}"></i>`).join('')}</div><div class="names">${BANDS.map((b) => `<span>${b.toUpperCase()}</span>`).join('')}</div>${[0, 1].map((i) => `<div class="cap2" data-i="${i}" role="slider" aria-label="${i ? 'Mid | High' : 'Low | Mid'} split" title="Drag sideways"></div><div class="val" data-i="${i}"></div>`).join('')}</div></div></div>${BANDS.map((b) => inst(b, 1)).join('')}</div>`;
    paints = [];
    el.innerHTML = `<div class="fu rul" style="${grid(0)}"><div class="face"></div><div class="lane" style="padding-right:10px"><div class="rscreen"><canvas class="ruler"></canvas><i class="ph"></i></div></div></div>${units}<div class="gapu"></div>${xo}<div class="blank">${BLANK}</div>`;
    bpmBox = el.querySelector('.bpm');
    cells = [...el.querySelectorAll('.bpm .tube, .bpm .dots')].map((c) => [
      ...c.children,
    ]);

    lanes = [...el.querySelectorAll<HTMLCanvasElement>('[data-l]')].map(
      (cv) => ({ ...specs[Number(cv.dataset.l)], cv }),
    );
    ruler = el.querySelector('.ruler');
    phs = [...el.querySelectorAll<HTMLElement>('.ph')];
    for (const sc of el.querySelectorAll<HTMLElement>('.screen, .rscreen'))
      sc.addEventListener('pointerdown', (e) => {
        const r = sc.getBoundingClientRect();
        const [v0, v1] = ctx.view();
        ctx.seek(v0 + ((e.clientX - r.left) / (r.width || 1)) * (v1 - v0));
      });
    for (const ch of el.querySelectorAll<HTMLElement>('.chassis')) {
      const id = ch.dataset.src as Source;
      const add = ch.querySelector<HTMLElement>(':scope > .fu .addt');
      if (add) add.onclick = () => addMenu(add, sigById(id));
      for (const k of ch.querySelectorAll<HTMLElement>(
        ':scope > .fu [data-k]',
      )) {
        const i = k.dataset.k === 'lo' ? 0 : 1;
        paints.push(
          knob(
            k,
            i ? 'Hi' : 'Lo',
            [0, 1, 0.01],
            sigById(id).fmt ?? f2,
            () => win(id)[i],
            (v) => {
              const w = win(id).slice() as SignalWindow;
              const lo = i ? w[0] + 0.01 : 0;
              const hi = i ? 1 : w[1] - 0.01;
              w[i] = Math.round(Math.max(lo, Math.min(hi, v)) * 100) / 100;
              ctx.set({ windows: { ...ctx.cfg().windows, [id]: w } });
              for (const l of lanes) if (l.src === id) paintLane(l);
            },
          ),
        );
      }
    }
    mods = [];
    for (const m of el.querySelectorAll<HTMLElement>('.tmod')) {
      const i = Number(m.dataset.i);
      const d = devs[i];
      const rule = m.querySelector('.rule') as HTMLElement;
      mods.push({
        d,
        vert: m.querySelector('.vert') as HTMLElement,
        rule,
        hp: m.querySelector('.hp'),
      });
      const tname = m.querySelector('.tname') as HTMLElement;
      m.addEventListener('click', (e) => {
        const t = e.target as HTMLElement;
        if (t.closest('button, .knob')) return;
        if (i !== open) toggle(i, i);
        else if (tname.contains(t)) toggle(i, -1);
      });
      const pk = m.querySelector('.pick') as HTMLElement;
      pk.onclick = () => pickMenu(pk, d);
      (m.querySelector('.rm') as HTMLElement).onclick = () => remove(i);
      const row = m.querySelector('.row');
      const P = () =>
        ctx.cfg().triggers[i] as unknown as Record<string, number>;
      if (row)
        for (const [key, label, min, max, step, fmt, marks] of RULES[
          d.t.rule
        ].knobs(sigById(d.t.source))) {
          const k = document.createElement('div');
          if (key === 'omin') k.className = 'orange';
          paints.push(
            knob(
              k,
              label,
              [min, max, step, marks],
              fmt,
              () => P()[key],
              (v) =>
                ctx.set({
                  triggers: triggersWith(i, {
                    ...P(),
                    [key]: v,
                  } as unknown as Trigger),
                }),
            ),
          );
          row.append(k);
        }
    }
    const beats = el.querySelectorAll<HTMLElement>('[data-bg]');
    for (const b of beats)
      b.onclick = () => {
        bg = b.dataset.bg as Bg;
        for (const x of beats)
          x.setAttribute('aria-pressed', String(x.dataset.bg === bg));
        for (const l of lanes) if (l.src === 'beats') paintLane(l);
      };
    const scale = el.querySelector('.scale') as HTMLElement;
    for (const c of el.querySelectorAll<HTMLElement>('.cap2')) {
      const i = Number(c.dataset.i);
      c.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        c.setPointerCapture?.(e.pointerId);
        const mv = (ev: PointerEvent) => {
          const r = scale.getBoundingClientRect();
          const u = Math.max(
            0,
            Math.min(1, (ev.clientX - r.left) / (r.width || 1)),
          );
          const x = xoSet(ctx.cfg().crossover, i, 20 * 1000 ** u);
          ctx.set({ crossover: x });
          paintXO();
        };
        const up = () => {
          c.removeEventListener('pointermove', mv);
          c.removeEventListener('pointerup', up);
          c.removeEventListener('pointercancel', up);
        };
        c.addEventListener('pointermove', mv);
        c.addEventListener('pointerup', up);
        c.addEventListener('pointercancel', up);
      });
    }
  }

  // the clicked module keeps its place on screen while the others fold around it
  function toggle(i: number, to: number) {
    const at = () =>
      el.querySelector(`.tmod[data-i="${i}"]`)?.getBoundingClientRect().top ??
      0;
    const top = at();
    open = to;
    rebuild();
    scrollBy(0, at() - top);
  }

  function rebuild() {
    build();
    sync();
    draw();
    live(lastT, lastPlaying);
  }

  function paintXO() {
    const [a, b] = ctx.cfg().crossover;
    const q = (s: string) => el.querySelectorAll<HTMLElement>(`.xo ${s}`);
    const [n0, n1, n2] = q('.names span');
    n0.style.left = pct(Math.sqrt(20 * a));
    n1.style.left = pct(Math.sqrt(a * b));
    n2.style.left = pct(Math.sqrt(b * 20000));
    const [t0, t1] = q('.track i');
    t0.style.width = pct(a);
    t1.style.width = `calc(${pct(b)} - ${pct(a)})`;
    q('.cap2').forEach((c, i) => {
      c.style.left = pct(i ? b : a);
      c.setAttribute('aria-valuenow', String(i ? b : a));
    });
    q('.val').forEach((v, i) => {
      v.style.left = pct(i ? b : a);
      v.textContent = fmtHz(i ? b : a);
    });
    for (const id of BANDS) {
      const c = el.querySelector(`.chassis[data-src=${id}] .iface .cap`);
      if (c) c.textContent = bandText(id);
    }
  }

  function paintLane(l: (typeof lanes)[number]) {
    const a = ctx.analysis();
    if (a) drawLane(lane, a, l.cv, sizeCv, l.spec());
  }
  function drawRuler() {
    const s = ruler && sizeCv(ruler);
    if (!s) return;
    const [g, w, h] = s;
    const [v0, v1] = lane.view;
    const span = v1 - v0;
    const step = [1, 2, 5, 10, 15, 30].find((k) => (w * k) / span >= 56) ?? 60;
    g.clearRect(0, 0, w, h);
    g.font = `9px ${ctx.colors.mono || 'monospace'}`;
    g.fillStyle = '#6f7378';
    for (let t = Math.ceil(v0 / step) * step; t <= v1; t += step) {
      const x = ((t - v0) / span) * w;
      g.fillRect(Math.round(x), h - 5, 1, 5);
      const m = Math.floor(t / 60);
      g.fillText(
        m ? `${m}:${String(t % 60).padStart(2, '0')}` : `${t}s`,
        x + 3,
        11,
      );
    }
  }
  function sync() {
    paintXO();
    for (const p of paints) p();
    for (const m of mods)
      m.rule.textContent = ruleText(ctx.cfg().triggers[m.d.i]);
  }
  function draw() {
    lane.view = ctx.view();
    drawRuler();
    for (const l of lanes) paintLane(l);
  }
  function nixies(t: number, playing: boolean, a: Analysis | null) {
    if (cells.length < 4 || !bpmBox) return;
    if (a !== countedFor || (!playing && t === 0)) {
      countedFor = a;
      countAt = -1;
      countDone = false;
    }
    if (playing && countAt < 0) countAt = performance.now();
    const ms =
      countAt < 0 || countDone ? COUNT_MS : performance.now() - countAt;
    countDone = countAt >= 0 && ms >= COUNT_MS;
    const idle = countAt < 0 ? 1 : 0;
    if (written[4] !== idle) {
      written[4] = idle;
      bpmBox.classList.toggle('idle', idle === 1);
    }
    const settled = countDone ? 1 : 0;
    if (written[5] !== settled) {
      written[5] = settled;
      bpmBox.classList.toggle('settled', settled === 1);
    }
    const bpm = idle ? 0 : bpmOf(a);
    for (let i = 0; i < 3; i++) {
      const d = Math.floor(bpm / 10 ** (2 - i)) % 10;
      put(
        i,
        ms < SETTLE[i] * COUNT_MS
          ? (d + 1 + Math.floor(ms / CYCLE_MS) + i * 3) % 10
          : d,
      );
    }
    let beat = -1;
    if (a && countAt >= 0) {
      let lo = 0;
      let hi = a.beats.length;
      while (lo < hi) {
        const m = (lo + hi) >> 1;
        if (a.beats[m] <= t) lo = m + 1;
        else hi = m;
      }
      if (lo > 0) beat = (lo - 1) % 4;
    }
    put(3, beat);
  }
  function put(i: number, v: number) {
    const was = written[i];
    if (v === was) return;
    written[i] = v;
    if (was >= 0) cells[i][was].classList.remove('on');
    if (v >= 0) cells[i][v].classList.add('on');
  }
  function live(t: number, playing: boolean) {
    lastT = t;
    lastPlaying = playing;
    const [v0, v1] = ctx.view();
    const p = (t - v0) / (v1 - v0);
    const left = `${(p * 100).toFixed(3)}%`;
    const hide = p < 0 || p > 1;
    for (const ph of phs) {
      ph.style.left = left;
      ph.hidden = hide;
    }
    const a = ctx.analysis();
    nixies(t, playing, a);
    for (const { d, vert, hp } of mods) {
      const r = d.res;
      if (!r || !a) continue;
      if (r.hits) {
        vert.classList.toggle('fire', hitsUpTo(r.hits, t, 0.12, 0.12) > 0);
        // the hit the playhead just passed glows like its output lamp
        let on = 0;
        let at = 0;
        if (playing)
          for (let k = 0; k < r.hits.length && r.hits[k] <= t; k++) {
            const f = hitGlow(t - r.hits[k]);
            if (f > on) {
              on = f;
              at = r.hits[k];
            }
          }
        if (!hp) continue;
        hp.hidden = on < 0.05;
        if (hp.hidden) continue;
        hp.style.left = `${(((at - v0) / (v1 - v0)) * 100).toFixed(3)}%`;
        hp.style.opacity = on.toFixed(3);
        hp.style.transform = `translate(-50%, -50%) scale(${(1 + on).toFixed(3)})`;
      } else if (r.curve)
        vert.style.setProperty(
          '--v',
          r.curve[
            Math.max(0, Math.min(a.frames - 1, Math.floor(t / a.dt)))
          ].toFixed(3),
        );
    }
  }

  return {
    el,
    build,
    sync,
    draw,
    live,
    closeMenus,
    jump(out) {
      const d = ctx.devs().find((x) => x.t.output === out);
      if (!d) return;
      if (open !== d.i) {
        open = d.i;
        rebuild();
      }
      const m = el.querySelector<HTMLElement>(`.tmod[data-i="${d.i}"]`);
      if (!m) return;
      const bar = el.closest('.app')?.querySelector<HTMLElement>('.topbar');
      scrollTo({
        top:
          m.getBoundingClientRect().top +
          scrollY -
          (bar?.offsetHeight ?? 0) -
          70,
        behavior: 'smooth',
      });
      m.classList.remove('flash');
      void m.offsetWidth;
      m.classList.add('flash');
    },
  };
}
