import type { ModulationState } from '../index';
import { createRandom } from '../random';
import {
  bgColors,
  FIELDS,
  type Field,
  flipY,
  kept,
  overriddenBy,
  pickerColor,
  type Tier,
  themeLabel,
  tierFor,
  toward,
  type Value,
  type Values,
} from './fields';
import { themeColors } from './themes';

export interface PanelEvents {
  change(key: string, value: Value | undefined, final: boolean): void; // undefined = unset
  resetAll(): void;
  undo(): void;
  newSeed(): void;
  regrow(): void;
  /** New seed, theme, tips and growth direction. */
  random(): void;
  burst(): void;
  gate(key: 'pulse' | 'flash'): void;
  openDaw(): void;
  embed(): void;
}
export interface Panel {
  el: HTMLElement;
  readonly tier: Tier;
  refresh(v: Values): void;
  setTier(t: Tier): void;
  /** Reset all reads Undo for 6 s; a click then calls on.undo(). */
  armUndo(): void;
  /** CV keys ('mod.hue') the loaded music drives; [] when none. */
  setDriven(keys: readonly string[]): void;
  /** Called every animation frame with the live readout. */
  meter(state: ModulationState): void;
  /** Puts the music line right above Get embed code, and pick at the end of Modulation. */
  setFooter(el: HTMLElement, pick: HTMLElement): void;
}

const GROUPS = [
  ['look', 'Look'],
  ['shape', 'Growth'],
  ['modulation', 'Modulation'],
] as const;
const TIERS = ['Simple', 'Advanced', 'Expert'];
// two-way switches stored as 1 or unset: [off, on]
const TOGGLES: Record<string, string[]> = {
  instantBranches: ['grow', 'instant'],
  instantNuclei: ['flow in', 'instant'],
};
const POS = [0, 0.5, 1];
const PLACE = ['top', 'center', 'bottom'];
const PLACE_X = ['left', 'center', 'right'];

// The one icon set: 16px box, stroked in currentColor (stroke styles in index.html).
export const ICONS = {
  regrow:
    '<path pathLength="1" d="M8 14V8M8 8C8 5.2 6.2 3.5 3 3.5c0 2.8 1.8 4.5 5 4.5ZM8 10c0-3.3 1.8-5.5 5-5.5 0 3.3-1.8 5.5-5 5.5Z"/>',
  pause: '<path d="M5.5 3.5v9M10.5 3.5v9"/>',
  play: '<path d="M5 3.2v9.6L12.5 8Z" fill="currentColor"/>',
  burst:
    '<path d="M8 1.5v3M8 11.5v3M1.5 8h3M11.5 8h3M3.4 3.4l2.1 2.1M10.5 10.5l2.1 2.1M12.6 3.4l-2.1 2.1M5.5 10.5l-2.1 2.1"/>',
  panel:
    '<rect x="1.75" y="2.75" width="12.5" height="10.5" rx="2"/><path d="M10 2.75v10.5"/>',
  info: '<circle cx="8" cy="8" r="6.25"/><path d="M8 7.25V11"/><circle cx="8" cy="5" r=".8" fill="currentColor" stroke="none"/>',
  reset: '<path d="M3 8a5 5 0 1 0 1.46-3.54M6.96 4.46h-2.5v-2.5"/>',
  die: '<rect x="2.5" y="2.5" width="11" height="11" rx="2.5"/><g fill="currentColor" stroke="none"><circle cx="5.5" cy="5.5" r="1"/><circle cx="8" cy="8" r="1"/><circle cx="10.5" cy="10.5" r="1"/></g>',
  chevron: '<path d="M4 6l4 4 4-4"/>',
  ext: '<path d="M6.5 3.5h6v6M12.5 3.5 4 12"/>',
  minus: '<path d="M4 8h8"/>',
  close: '<path d="M4.5 4.5l7 7M11.5 4.5l-7 7"/>',
  plus: '<path d="M4 8h8M8 4v8"/>',
  code: '<path d="M5.5 4.5 2 8l3.5 3.5M10.5 4.5 14 8l-3.5 3.5"/>',
  copy: '<rect x="5.5" y="5.5" width="8" height="8" rx="1.5"/><path d="M10.5 3.5V3A1.5 1.5 0 0 0 9 1.5H4A1.5 1.5 0 0 0 2.5 3v5A1.5 1.5 0 0 0 4 9.5h.5"/>',
  note: '<path d="M6 12V3.5l6-1.5v8"/><circle cx="4.5" cy="12" r="1.5"/><circle cx="10.5" cy="10" r="1.5"/>',
  noNote:
    '<path d="M6 12V3.5l6-1.5v8"/><circle cx="4.5" cy="12" r="1.5"/><circle cx="10.5" cy="10" r="1.5"/><path d="M2.5 2.5l11 11"/>',
  check: '<path d="M3.5 8.5l3 3 6-7"/>',
  gauge:
    '<path d="M2.2 11.5a6 6 0 1 1 11.6 0"/><path d="M8 9.6 4.6 7.4"/><circle cx="8" cy="9.8" r=".9" fill="currentColor" stroke="none"/><path d="M3.6 6.2l.7.4M8 3.8v.8M12.4 6.2l-.7.4" stroke-width="1.2"/>',
  firework:
    '<circle cx="8" cy="8" r="1.75"/><path d="M8 1.5V4M8 12v2.5M1.5 8H4M12 8h2.5"/><g fill="currentColor" stroke="none"><circle cx="3.6" cy="3.6" r=".9"/><circle cx="12.4" cy="3.6" r=".9"/><circle cx="3.6" cy="12.4" r=".9"/><circle cx="12.4" cy="12.4" r=".9"/></g>',
  taller: '<path d="M8 2v12M5 4.5l3-3 3 3M5 11.5l3 3 3-3"/>',
  shorter: '<path d="M5 2.5l3 3 3-3M5 13.5l3-3 3 3M3 8h10"/>',
  float:
    '<rect x="1.75" y="2.75" width="12.5" height="10.5" rx="2"/><rect x="8" y="7.75" width="4.5" height="3.5" rx=".75" fill="currentColor" stroke="none"/>',
  dock: '<rect x="1.75" y="2.75" width="12.5" height="10.5" rx="2"/><rect x="3.5" y="4.5" width="9" height="2.25" rx=".75" fill="currentColor" stroke="none"/>',
  full: '<path d="M2.5 6V2.5H6M10 2.5h3.5V6M13.5 10v3.5H10M6 13.5H2.5V10"/>',
};
type Icon = keyof typeof ICONS;

export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: Partial<HTMLElementTagNameMap[K]> = {},
  ...kids: (Node | string)[]
): HTMLElementTagNameMap[K] {
  const e = Object.assign(document.createElement(tag), props);
  e.append(...kids);
  return e;
}
export function icon(name: Icon): SVGSVGElement {
  const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  s.setAttribute('viewBox', '0 0 16 16');
  s.setAttribute('aria-hidden', 'true');
  s.innerHTML = ICONS[name];
  return s;
}
const same = (a: Value | undefined, b: [number, number]) =>
  Array.isArray(a) && a[0] === b[0] && a[1] === b[1];
const place = (x: number, y: number) =>
  y === 0.5 && x === 0.5
    ? 'center'
    : `${PLACE[y * 2]} ${PLACE_X[x * 2]}`
        .replace('center ', '')
        .replace(' center', '');
const posText = ([x, y]: [number, number]) =>
  POS.includes(x) && POS.includes(y) ? place(x, y) : `${x}, ${flipY(y)}`;
/** 'Tip speed (px/s)' -> ['Tip speed', 'px/s'] */
const split = (label: string): [string, string] => {
  const m = /^(.*?)(?: \((.+)\))?$/.exec(label) as RegExpExecArray;
  return [m[1], m[2] ?? ''];
};
/** undefined when x is the field's default, so the link stays short. */
const dropDef = (f: Field, x: Value): Value | undefined =>
  JSON.stringify(x) === JSON.stringify(f.def) ? undefined : x;
const byField = (k: string) => FIELDS.find((f) => f.key === k) as Field;
const nameOf = (k: string) =>
  split(FIELDS.find((f) => f.key === k)?.label ?? k)[0];
const defText = (f: Field, unit: string) =>
  f.def === undefined
    ? f.kind === 'number'
      ? 'random'
      : 'auto'
    : Array.isArray(f.def)
      ? posText(f.def)
      : `${f.def}${unit && ` ${unit}`}`;
const foot = (f: Field, unit: string) =>
  f.kind === 'range' && f.def === undefined && f.group !== 'modulation'
    ? `Default: follows ${f.key === 'tipSpeed' ? 'Growth speed' : 'Branching'}`
    : `Default ${defText(f, unit)}${f.live ? '' : ' · Changing it regrows the picture'}`;
const LOCKOUT = 1.5; // s, the library's burst lockout
const BURST_TITLE = 'Burst (B)';
const ZOOMS = [1, 1.5, 2, 3, 4, 6, 8]; // − / + steps
const fill = (s: HTMLInputElement) =>
  s.style.setProperty(
    '--p',
    String((+s.value - +s.min) / (+s.max - +s.min || 1)),
  );

let panels = 0; // one arrowhead marker id per panel
type Mode = 'toward' | 'radial' | 'inward';
interface Row {
  f: Field;
  el: HTMLElement;
  sync(v: Values): void;
}

export function createPanel(
  v0: Values,
  on: PanelEvents,
  tier0: Tier = tierFor(v0),
): Panel {
  let tier = tier0;
  let radial = false;
  let mode: Mode = 'toward';
  let next: 'start' | 'target' = 'start'; // what a toward click on the grid sets
  let dragSpread = false; // keep the Spread slider while it is dragged to 1
  let lastSpread = 0.35;
  const rows: Row[] = [];
  let held: HTMLInputElement | null = null; // a CV slider under the pointer: the meter leaves it alone
  const release = () => {
    held = null;
  };
  document.addEventListener('pointerup', release);
  document.addEventListener('pointercancel', release);
  const meters: {
    key: string;
    s: HTMLInputElement;
    n: HTMLInputElement;
    el: HTMLElement;
  }[] = [];
  let driven = new Set<string>();
  let lastV = v0;
  const emit = on.change.bind(on);
  const root = h('div', { id: 'mpanel' });

  const ib = (name: Icon, label: string, onclick: () => void, title = label) =>
    h(
      'button',
      { type: 'button', className: 'ib', ariaLabel: label, title, onclick },
      icon(name),
    );

  // The label is the help button: it opens a note under its row; one note at a time.
  let openNote: [HTMLButtonElement, HTMLElement] | null = null;
  const closeNote = () => {
    if (!openNote) return;
    openNote[0].setAttribute('aria-expanded', 'false');
    openNote[1].hidden = true;
    openNote = null;
  };
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') closeNote();
  });
  function help(
    id: string,
    name: string,
    text: string,
    foot: string,
  ): [HTMLElement, HTMLElement] {
    const note = h(
      'div',
      { id, className: 'hlp', hidden: true },
      h('p', { textContent: text }),
      h('p', { className: 'foot', textContent: foot }),
    );
    const btn = h('button', {
      type: 'button',
      className: 'lbl',
      textContent: name,
    });
    btn.setAttribute('aria-expanded', 'false');
    btn.setAttribute('aria-controls', id);
    btn.onclick = () => {
      const was = openNote?.[1] === note;
      closeNote();
      if (was) return;
      openNote = [btn, note];
      note.hidden = false;
      btn.setAttribute('aria-expanded', 'true');
    };
    return [h('span', { className: 'lblc' }, btn), note];
  }
  const seg = (
    name: string,
    label: string,
    choices: string[],
    pick: (c: string) => void,
    labels = choices,
  ): [HTMLElement, HTMLInputElement[]] => {
    const radios = choices.map((c) => {
      const r = h('input', { type: 'radio', name, value: c });
      r.onchange = () => pick(c);
      return r;
    });
    const el = h(
      'div',
      { className: 'seg', role: 'radiogroup', ariaLabel: label },
      ...radios.map((r, i) =>
        h('label', {}, r, h('span', { textContent: labels[i] })),
      ),
    );
    return [el, radios];
  };
  const slider = (f: Field, label: string, get: () => Value) => {
    const el = h('input', {
      type: 'range',
      min: String(f.min),
      max: String(f.max),
      step: String(f.step),
      ariaLabel: label,
      title: 'Double-click to reset',
    });
    el.ondblclick = () => emit(f.key, undefined, true);
    el.oninput = () => {
      dragSpread = f.key === 'spread';
      emit(f.key, get(), false);
    };
    el.onchange = () => {
      dragSpread = false;
      emit(f.key, get(), true);
    };
    return el;
  };

  function makeRow(f: Field): Row {
    const [name, unit] = split(f.label);
    const id = `help-${f.key.replace('.', '-')}`;
    const cur = (v: Values) =>
      f.key === 'growTo' ? toward(v) : f.key in v ? v[f.key] : f.def;
    const [head, pop] = help(id, name, f.help, foot(f, unit));
    const el = h('div', { className: `row ${f.kind}` });
    el.dataset.key = f.key;
    let ctl: Node[] = [];
    let full: Node[] = [];
    let described: HTMLElement[];
    let sync: (v: Values) => void;

    if (f.key in TOGGLES) {
      const choices = TOGGLES[f.key];
      const [g, radios] = seg(`seg-${f.key}`, name, choices, (c) =>
        emit(f.key, c === choices[1] ? 1 : undefined, true),
      );
      ctl = [g];
      described = [g];
      sync = (v) => {
        radios[0].checked = cur(v) !== 1;
        radios[1].checked = cur(v) === 1;
      };
    } else if (f.kind === 'range') {
      const s = slider(f, name, () => Number(s.value));
      const n = h('input', {
        type: 'number',
        className: 'val',
        min: String(f.min),
        max: String(f.max),
        step: String(f.step),
        placeholder: f.key === 'backgroundMotion' ? 'none' : 'auto',
        ariaLabel: `${name} value`,
      });
      let shown = '';
      const chip = h('span', { className: 'st' });
      if (f.key.startsWith('mod.')) {
        meters.push({ key: f.key, s, n, el });
        s.addEventListener('pointerdown', () => {
          held = s;
        });
        head.append(chip);
      }
      // density is an option row, but music can drive it too
      if (f.key === 'density') head.append(chip);
      n.onchange = () => {
        const x = Number(n.value);
        if (n.value === shown) return;
        if (n.value.trim() === '' || !Number.isFinite(x)) n.value = shown;
        else
          emit(
            f.key,
            Math.min(
              f.max as number,
              Math.max(
                f.min as number,
                (f.step as number) >= 1 ? Math.round(x) : x,
              ),
            ),
            true,
          );
      };
      n.onkeydown = (e) => {
        if (e.key === 'Escape') n.value = shown;
        if (e.key === 'Escape' || e.key === 'Enter') n.blur();
      };
      ctl = [
        h(
          'span',
          { className: 'valw' },
          n,
          ...(unit
            ? [h('span', { className: 'unit', textContent: unit })]
            : []),
        ),
      ];
      full = [s];
      described = [s];
      sync = (v) => {
        const x = cur(v) as number | undefined;
        shown = x === undefined ? '' : String(x);
        // Background motion at 0 reads "none", its placeholder
        if (f.key === 'backgroundMotion' && x === 0) shown = '';
        n.value = shown;
        s.value = String(x ?? f.min);
        fill(s);
        s.setAttribute(
          'aria-valuetext',
          x === undefined
            ? 'auto'
            : f.key === 'backgroundMotion' && x === 0
              ? 'none'
              : `${x}${unit && ` ${unit}`}`,
        );
        chip.textContent = driven.has(f.key)
          ? '♪ music'
          : f.key in v
            ? 'held'
            : 'auto';
        if (f.key === 'density') chip.hidden = !driven.has(f.key);
        el.classList.toggle('driven', driven.has(f.key));
      };
    } else if (f.kind === 'select' && f.key === 'theme') {
      const o = (c: string) =>
        h('option', { value: c, textContent: themeLabel(c) });
      const s = h('select', { ariaLabel: name }, ...(f.choices ?? []).map(o));
      s.onchange = () => emit(f.key, s.value, true);
      const edited = h('span', { className: 'edited', textContent: 'edited' });
      head.append(edited);
      ctl = [s];
      described = [s];
      sync = (v) => {
        s.value = String(cur(v));
        edited.hidden = !Object.keys(v).some((k) => k.startsWith('colors.'));
      };
    } else if (f.kind === 'select') {
      const [g, radios] = seg(`seg-${f.key}`, name, f.choices ?? [], (c) =>
        emit(f.key, c, true),
      );
      ctl = [g];
      described = [g];
      sync = (v) => {
        for (const r of radios) r.checked = r.value === cur(v);
      };
    } else if (f.kind === 'number') {
      let shown = '';
      const s = h('input', {
        type: 'number',
        className: 'seed',
        min: '0',
        step: '1',
        ariaLabel: name,
      });
      s.onchange = () => {
        if (/^\d+$/.test(s.value)) emit(f.key, Number(s.value), true);
        else s.value = shown;
      };
      s.onkeydown = (e) => {
        if (e.key === 'Escape') s.value = shown;
        if (e.key === 'Escape' || e.key === 'Enter') s.blur();
      };
      ctl = [
        h(
          'span',
          { className: 'seedw' },
          ib('die', 'New seed', () => on.newSeed()),
          s,
        ),
      ];
      described = [s];
      sync = (v) => {
        shown = String(v.seed);
        s.value = shown;
      };
    } else {
      // pos: x/y sliders for fine values (Expert), under the shared Grow from/Grow to grid
      const mk = (axis: string): HTMLInputElement =>
        slider({ ...f, min: 0, max: 1, step: 0.01 }, `${name} ${axis}`, () => [
          Number(sx.value),
          flipY(Number(sy.value)),
        ]);
      const sx: HTMLInputElement = mk('x');
      const sy: HTMLInputElement = mk('y');
      const val = h('span', { className: 'val' });
      ctl = [val];
      full = [
        h(
          'div',
          { className: 'xy' },
          h('span', { textContent: 'x' }),
          sx,
          h('span', { textContent: 'y' }),
          sy,
        ),
      ];
      described = [sx, sy];
      sync = (v) => {
        const x = cur(v) as [number, number];
        sx.value = String(x[0]);
        sy.value = String(flipY(x[1]));
        fill(sx);
        fill(sy);
        val.textContent = `${x[0]}, ${flipY(x[1])}`;
      };
    }
    for (const d of described) d.setAttribute('aria-describedby', id);
    const reset = h(
      'button',
      {
        type: 'button',
        className: 'reset',
        title: 'Back to default',
        ariaLabel: `Reset ${name} to ${defText(f, unit)}`,
        onclick: () => emit(f.key, undefined, true),
      },
      icon('reset'),
    );
    let by: string[] = [];
    const overTxt = h('span');
    const clear = h('button', {
      type: 'button',
      textContent: 'Clear',
      onclick: () => {
        for (const k of by) emit(k, undefined, true);
      },
    });
    const over = h('p', { className: 'over', hidden: true }, overTxt, clear);
    // slider rows reset by double-click, so the slider gets the reset slot's width
    el.append(
      head,
      ...ctl,
      ...(f.kind === 'range' ? [] : [reset]),
      ...full,
      over,
      pop,
    );
    return {
      f,
      el,
      sync(v) {
        sync(v);
        const set = f.key in v && f.key !== 'seed';
        el.classList.toggle('set', set);
        reset.hidden = !set || f.key === 'theme';
        by = overriddenBy(f.key, v);
        const names = by.map(nameOf);
        el.classList.toggle('overridden', by.length > 0);
        over.hidden = by.length === 0;
        overTxt.textContent = `Overridden by ${names.join(' / ')} · `;
        clear.ariaLabel = `Clear ${names.join(' and ')}`;
      },
    };
  }

  // a color picker and its caption; a theme change or Reset brings the theme's colors back
  function makeSwatch(f: Field): Row {
    const cap = f.label.replace(/ color$/, '').toLowerCase();
    const s = h('input', { type: 'color', ariaLabel: f.label });
    s.setAttribute('aria-describedby', 'help-colors');
    s.oninput = s.onchange = () => emit(f.key, s.value, true); // live: no regrow field is a color
    const el = h(
      'div',
      { className: 'sw' },
      s,
      h('span', { className: 'cap', textContent: cap }),
    );
    el.dataset.key = f.key;
    return {
      f,
      el,
      sync(v) {
        s.value = pickerColor(f.key as `colors.${'hypha'}`, v);
        s.title = s.value;
      },
    };
  }

  // zoom and focus: the zoom row and the picture; auto bursts and drift: link and embed only
  for (const f of FIELDS)
    if (
      f.group !== 'view' &&
      f.key !== 'autoBursts' &&
      f.key !== 'drift' &&
      f.key !== 'grows' &&
      f.key !== 'targets' &&
      f.key !== 'backgroundPattern' &&
      f.key !== 'colors.background'
    )
      rows.push(f.kind === 'color' ? makeSwatch(f) : makeRow(f));
  const byKey = (k: string) =>
    rows.find((r) => r.f.key === k)?.el as HTMLElement;
  const swatches = rows
    .filter((r) => r.f.kind === 'color' && r.f.key !== 'colors.background')
    .map((r) => r.el);
  // Background: the palette's second line, four buckets; the count sets the kind:
  // none transparent, one plain, 2–4 a moving pattern (its pattern and motion rows show then)
  const bgField = byField('colors.background');
  const SLOTS = 4;
  const RAMP: Record<number, string[]> = {
    2: ['deep', 'light'],
    3: ['deep', 'mid', 'light'],
    4: ['deep', 'dark', 'mid', 'light'],
  };
  const setBg = (l: string[]) =>
    emit(bgField.key, l.length ? l.join(',') : 'transparent', true);
  const bgStrip = h('div', { className: 'strip bgstrip' });
  const bgInputs: HTMLInputElement[] = [];
  let bgShape = -1;
  const themeBg = (v: Values) =>
    (
      themeColors(typeof v.theme === 'string' ? v.theme : 'cyan') ??
      themeColors('cyan')
    )?.background ?? [];
  function syncBg(v: Values) {
    const cols = bgColors(v);
    // rebuilt only when the count changes, so a color picker stays open while it drags
    if (cols.length !== bgShape) {
      bgShape = cols.length;
      bgInputs.length = 0;
      const slots: HTMLElement[] = [];
      for (let i = 0; i < SLOTS; i++) {
        const filled = i < cols.length;
        // no colors: the first bucket shows the transparency
        const none = cols.length === 0 && i === 0;
        const name =
          cols.length <= 1
            ? 'background'
            : `${RAMP[cols.length][i]} background`;
        const s = h('input', {
          type: 'color',
          ariaLabel: filled
            ? name
            : none
              ? 'Background: transparent; pick a color'
              : 'Add a background color',
          title: filled
            ? ''
            : none
              ? 'Transparent: pick a color'
              : 'Add a color',
        });
        s.setAttribute('aria-describedby', 'help-background');
        if (filled) {
          s.oninput = s.onchange = () => {
            const l = bgColors(lastV);
            l[i] = s.value;
            setBg(l);
          };
          bgInputs.push(s);
        } else {
          // an empty bucket: its pick adds a color at the end, once the picker closes
          s.value = themeBg(v)[i] ?? cols[cols.length - 1] ?? '#000000';
          s.onchange = () => setBg([...bgColors(lastV), s.value]);
        }
        const el = h(
          'div',
          { className: `sw${filled ? '' : none ? ' none' : ' empty'}` },
          s,
          filled ? '' : icon('plus'),
          h('span', {
            className: 'cap',
            // one color, or none: background; with more, each color's place from deep to light
            textContent:
              filled || none
                ? cols.length <= 1
                  ? 'background'
                  : RAMP[cols.length][i]
                : '',
            title: filled ? name : none ? 'transparent' : '',
          }),
        );
        if (filled)
          el.append(
            h(
              'button',
              {
                type: 'button',
                className: 'bgdel',
                title: 'Remove',
                ariaLabel: `Remove ${name}`,
                onclick: () => setBg(bgColors(lastV).filter((_, j) => j !== i)),
              },
              icon('close'),
            ),
          );
        slots.push(el);
      }
      bgStrip.replaceChildren(...slots);
    }
    for (const [i, s] of bgInputs.entries()) {
      s.value = cols[i];
      s.title = s.value;
    }
  }
  const [bgHead, bgNote] = help(
    'help-background',
    'Background colors',
    'Up to four colors from deep to light. None is a transparent background, one a plain color, and 2–4 a slowly moving pattern. Picking a theme brings back its own.',
    'Default from theme',
  );
  const bgColorsRow = h(
    'div',
    { className: 'row colors bgcolors' },
    bgHead,
    bgStrip,
    bgNote,
  );
  bgColorsRow.dataset.key = 'background';
  rows.push({ f: bgField, el: bgColorsRow, sync: syncBg });

  // Background pattern: how 2–4 colors are laid out and move
  const groundField = byField('backgroundPattern');
  const [styleHead, styleNote] = help(
    'help-ground',
    'Background pattern',
    'How 2–4 background colors are laid out, from deep to light. Glow is a soft, wide light drifting over the whole picture; Lamp is a small pool of light sliding over a dark, grimy ground; Trails are faint dark paths through the earth, like old roots, slowly shifting. One color is a plain background, none a transparent one.',
    'Default Glow',
  );
  const [bgSeg, bgRadios] = seg(
    'backgroundPattern',
    'Background pattern',
    ['glow', 'lamp', 'trails'],
    (m) => emit('backgroundPattern', m === 'glow' ? undefined : m, true),
    ['Glow', 'Lamp', 'Trails'],
  );
  const styleRow = h(
    'div',
    { className: 'row bgstyle' },
    styleHead,
    bgSeg,
    styleNote,
  );
  styleRow.dataset.key = 'backgroundPattern';
  rows.push({
    f: groundField,
    el: styleRow,
    sync(v) {
      for (const r of bgRadios)
        r.checked = r.value === (v.backgroundPattern ?? 'glow');
    },
  });

  const [cHead, cPop] = help(
    'help-colors',
    'Mycelium colors',
    'Change single colors of the theme: the threads, their growing tips, the dots streaming inside and the glow where threads join. Picking a theme resets them.',
    'Default from theme',
  );
  const colorsRow = h(
    'div',
    { className: 'row colors' },
    cHead,
    h('div', { className: 'strip' }, ...swatches),
    cPop,
  );
  colorsRow.dataset.key = 'colors';

  // Toward/radial follow from the shared spread value; inward is stored as grows.
  // Presets (library y counts from the top): radial from the centre, toward bottom left→top right, inward to the centre.
  const [gSeg, growsRadios] = seg(
    'grows',
    'Grows',
    ['toward', 'radial', 'inward'],
    (m) => {
      const put = (k: string, x: Value | undefined) =>
        emit(k, x === undefined ? x : dropDef(byField(k), x), true);
      if (m === 'inward') put('grows', 'inward');
      else
        for (const k of ['grows', 'targets']) if (k in lastV) put(k, undefined);
      if (m === 'radial') put('growFrom', [0.5, 0.5]);
      else if (m === 'inward') {
        put('growTo', [0.5, 0.5]);
        put('tips', 12); // from every side: more tips fill the frame
      } else {
        put('growFrom', [0, 1]);
        put('growTo', [1, 0]);
      }
      // toward and inward: back to the last spread below 1
      put('spread', m === 'radial' ? 1 : lastSpread);
    },
  );
  const growsEl = h('div', { className: 'row select grows' }, gSeg);
  growsEl.dataset.key = 'grows';

  // One 3x3 grid for Grow from and Grow to. Its buttons are not radios: a click sets the next point.
  const CW = 48;
  const CH = 34;
  const W = CW * 3;
  const H = CH * 3;
  const px = ([x, y]: [number, number]) => [
    CW / 2 + x * 2 * CW,
    CH / 2 + y * 2 * CH,
  ];
  const SPOTS = [
    [0.15, 0],
    [0.7, 0],
    [1, 0.35],
    [1, 0.85],
    [0.45, 1],
    [0, 0.6],
  ].map(([x, y]) => [x * W, y * H]);
  const grid = h('div', {
    className: 'grid',
    role: 'group',
    ariaLabel: 'Grow from and Grow to',
  });
  const cells: [HTMLButtonElement, [number, number]][] = [];
  let focused = 0;
  const pos = (k: 'growFrom' | 'growTo') =>
    k === 'growTo'
      ? toward(lastV)
      : ((lastV.growFrom ?? byField(k).def) as [number, number]);
  const clickCell = (c: [number, number]) => {
    if (mode === 'radial') emit('growFrom', c, true);
    else if (mode === 'inward')
      lastV.targets === 'random' ? on.newSeed() : emit('growTo', c, true);
    else if (next === 'start') {
      emit('growFrom', c, true);
      next = 'target';
    } else {
      if (!same(pos('growFrom'), c)) emit('growTo', c, true);
      next = 'start';
    }
    labelGrid();
  };
  // the group name says what a click sets: the cells are not radios
  const labelGrid = () => {
    const to = mode === 'toward' ? next === 'target' : mode === 'inward';
    grid.ariaLabel =
      mode === 'inward' && lastV.targets === 'random'
        ? 'New random targets'
        : `Grow from and Grow to, next: ${to ? 'Grow to' : 'Grow from'}`;
  };
  for (const y of POS)
    for (const x of POS) {
      const i = cells.length;
      const b = h('button', { type: 'button', tabIndex: i ? -1 : 0 }, h('i'));
      b.onclick = () => clickCell([x, y]);
      b.onfocus = () => {
        cells[focused][0].tabIndex = -1;
        b.tabIndex = 0;
        focused = i;
      };
      b.onkeydown = (e) => {
        const d = {
          ArrowLeft: [-1, 0],
          ArrowRight: [1, 0],
          ArrowUp: [0, -1],
          ArrowDown: [0, 1],
        }[e.key];
        if (!d) return;
        e.preventDefault();
        const nx = Math.min(2, Math.max(0, (i % 3) + d[0]));
        const ny = Math.min(2, Math.max(0, Math.floor(i / 3) + d[1]));
        cells[ny * 3 + nx][0].focus();
      };
      cells.push([b, [x, y]]);
      grid.append(b);
    }
  const SVG = 'http://www.w3.org/2000/svg';
  const arrowId = `mp-arrow-${++panels}`;
  const overlay = document.createElementNS(SVG, 'svg');
  overlay.setAttribute('viewBox', `0 0 ${W} ${H}`);
  overlay.setAttribute('aria-hidden', 'true');
  overlay.innerHTML = `<defs><marker id="${arrowId}" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="5" markerHeight="5" orient="auto-start-reverse"><path d="M0 0L10 5L0 10z"/></marker></defs><g></g>`;
  const arrows = overlay.lastChild as SVGGElement;
  grid.append(overlay);
  // a straight arrow from a to b, trimmed by ta at the start and tb at the end
  const arrow = (a: number[], b: number[], ta: number, tb: number, w = 2) => {
    const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    const ux = (b[0] - a[0]) / l;
    const uy = (b[1] - a[1]) / l;
    const r = (n: number) => Math.round(n * 10) / 10;
    const p = document.createElementNS(SVG, 'path');
    p.setAttribute(
      'd',
      `M${r(a[0] + ux * ta)} ${r(a[1] + uy * ta)} L${r(b[0] - ux * tb)} ${r(b[1] - uy * tb)}`,
    );
    p.setAttribute('stroke-width', String(w));
    p.setAttribute('marker-end', `url(#${arrowId})`);
    arrows.append(p);
  };
  const [tSeg, tRadios] = seg(
    'targets',
    'Targets',
    ['one', 'random'],
    (c) => emit('targets', c === 'random' ? c : undefined, true),
    ['One target', 'Random targets'],
  );
  tSeg.classList.add('sub');
  growsEl.append(tSeg);
  const placeEl = h('div', { className: 'row pick' }, grid);
  placeEl.dataset.key = 'place';
  function syncPlace(v: Values) {
    const from = pos('growFrom');
    const to = pos('growTo');
    const random = mode === 'inward' && v.targets === 'random';
    labelGrid();
    for (const [b, c] of cells) {
      const s = mode !== 'inward' && same(from, c);
      const t =
        mode === 'toward' || (mode === 'inward' && !random)
          ? same(to, c)
          : false;
      b.className = s ? 'start' : t ? 'to' : '';
      b.ariaLabel = `${place(c[0], c[1])}${s ? ', Grow from' : t ? ', Grow to' : ''}`;
    }
    for (const r of tRadios) r.checked = (r.value === 'random') === random;
    arrows.replaceChildren();
    const a = px(from);
    const b = px(to);
    if (mode === 'toward') {
      if (!same(from, to)) arrow(a, b, 9, 11);
    } else if (mode === 'radial')
      for (let k = 0; k < 8; k++) {
        const t = ((k + 0.5) / 8) * Math.PI * 2;
        const c = (x: number, hi: number) => Math.max(3, Math.min(hi - 3, x));
        const end = [
          c(a[0] + Math.cos(t) * 40, W),
          c(a[1] + Math.sin(t) * 40, H),
        ];
        const d = Math.hypot(end[0] - a[0], end[1] - a[1]);
        if (d > 18) arrow(a, end, 10, 0, 1.5);
      }
    else if (random) {
      // where the targets land is an indication only, from the seed
      const rnd = createRandom(Number(v.seed));
      const n = Number(v.tips ?? byField('tips').def);
      // at most the six edge spots, so the arrows stay readable
      for (let k = 0; k < Math.min(n, 6); k++) {
        const t = [(0.15 + 0.7 * rnd()) * W, (0.15 + 0.7 * rnd()) * H];
        const ring = document.createElementNS(SVG, 'circle');
        ring.setAttribute('cx', String(Math.round(t[0])));
        ring.setAttribute('cy', String(Math.round(t[1])));
        ring.setAttribute('r', '5');
        arrows.append(ring);
        arrow(SPOTS[k], t, 2, 8, 1.4);
      }
    } else
      for (const s of SPOTS)
        if (Math.hypot(s[0] - b[0], s[1] - b[1]) >= 22) arrow(s, b, 2, 12, 1.5);
  }

  // Gates: the Burst button shows the lockout ring (--lock on the root, 1 = just fired).
  let lock = 0;
  const pressBurst = (b: HTMLElement) => {
    if (lock > 0) {
      b.title = `next in ${lock.toFixed(1)} s`;
      b.classList.remove('shake');
      void b.offsetWidth; // restarts the animation on a repeat press
      b.classList.add('shake');
    }
    on.burst();
  };
  const unshake = (e: Event) =>
    (e.currentTarget as HTMLElement).classList.remove('shake');
  const gateBtn = (
    name: string,
    key: string,
    press: (b: HTMLElement) => void,
  ) => {
    const lamp = h('span', { className: 'lamp' });
    const b = h(
      'button',
      { type: 'button', className: 'gate', title: `${name} (${key})` },
      lamp,
      name,
    );
    b.setAttribute('aria-keyshortcuts', key);
    b.onclick = () => press(b);
    return b;
  };
  const gates = [
    gateBtn('Burst', 'B', pressBurst),
    gateBtn('Pulse', 'P', () => on.gate('pulse')),
    gateBtn('Flash', 'F', () => on.gate('flash')),
  ];
  const burstBtn = gates[0];
  burstBtn.addEventListener('animationend', unshake);
  (gates[0].firstChild as HTMLElement).classList.add('lockring');
  const lamps = gates.map((b) => b.firstChild as HTMLElement);
  const gatebar = h('div', { className: 'gatebar' }, ...gates);
  document.addEventListener('keydown', (e) => {
    const t = document.activeElement;
    if (
      root.hidden ||
      document.querySelector('dialog[open]') ||
      e.altKey ||
      e.ctrlKey ||
      e.metaKey ||
      e.shiftKey ||
      e.repeat ||
      t?.matches(
        'input:not([type=range],[type=radio],[type=checkbox]),select,textarea,[contenteditable]',
      )
    )
      return;
    const k = e.key.toLowerCase();
    if (k === 'b') pressBurst(burstBtn);
    else if (k === 'p') on.gate('pulse');
    else if (k === 'f') on.gate('flash');
    else if (k === 'd') on.openDaw();
  });
  // Last written value per output (lock, burst, pulse, flash): a style is written only on change.
  const last = new Float64Array(4).fill(-1);
  const put = (i: number, el: HTMLElement, name: string, x: number) => {
    const q = Math.round(x * 50) / 50;
    if (q === last[i]) return;
    last[i] = q;
    el.style.setProperty(name, String(q));
  };

  const toggle = ib('panel', 'Settings', () =>
    setOpen(root.classList.contains('collapsed')),
  );
  toggle.setAttribute('aria-controls', 'mp-main');

  // Zoom row in Look: − value + reset, fixed size; the wheel on the picture zooms too (main.ts).
  let zoom = 1;
  const zv = h('span', { className: 'zv' });
  // aria-disabled, not disabled: a focused − at 1× must keep the focus
  const zbtn = (name: Icon, label: string, to: () => number | undefined) => {
    const b = ib(name, label, () => {
      if (b.getAttribute('aria-disabled') !== 'true') emit('zoom', to(), true);
    });
    return b;
  };
  const zout = zbtn('minus', 'Zoom out', () => {
    const z = [...ZOOMS].reverse().find((s) => s < zoom - 1e-6) ?? 1;
    return z > 1 ? z : undefined;
  });
  const zin = zbtn(
    'plus',
    'Zoom in',
    () => ZOOMS.find((s) => s > zoom + 1e-6) ?? 8,
  );
  const zreset = zbtn('reset', 'Reset zoom to 1×', () => undefined);
  const chip = h(
    'div',
    { className: 'zoom', role: 'group', ariaLabel: 'Zoom' },
    zout,
    zv,
    zin,
    zreset,
  );
  const [zHead, zPop] = help(
    'help-zoom',
    'Zoom',
    'Magnifies the picture, 1× to 8×. You can also scroll on the picture to zoom, and click it to pick the point the zoom centers on.',
    'Default 1×',
  );
  const zoomRow = h('div', { className: 'row zoomrow' }, zHead, chip, zPop);
  zoomRow.dataset.key = 'zoom';
  const dots = TIERS.map(() =>
    h('span', {
      className: 'dot',
      hidden: true,
      title: 'Settings changed here',
    }),
  );
  const tabs = TIERS.map((name, i) =>
    h(
      'button',
      {
        type: 'button',
        role: 'tab',
        id: `mp-tab-${i}`,
        onclick: () => api.setTier(i as Tier),
      },
      name,
      dots[i],
    ),
  );
  let need: Tier = 0;
  const tablist = h(
    'div',
    { role: 'tablist', className: 'tabs', ariaLabel: 'Settings level' },
    ...tabs,
  );
  tablist.onkeydown = (e) => {
    const d = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
    if (!d) return;
    e.preventDefault();
    api.setTier(((tier + d + 3) % 3) as Tier);
    tabs[tier].focus();
  };
  const body = h('div', { className: 'body', role: 'tabpanel' });
  let undoT: ReturnType<typeof setTimeout> | undefined;
  let atDefault = true;
  const resetTxt = h('span', { textContent: 'Reset' });
  const disarm = () => {
    clearTimeout(undoT);
    undoT = undefined;
    resetTxt.textContent = 'Reset';
    resetAll.disabled = atDefault;
  };
  const resetAll = h(
    'button',
    {
      type: 'button',
      className: 'act',
      onclick: () => {
        if (!undoT) return on.resetAll();
        disarm();
        on.undo();
      },
    },
    icon('reset'),
    resetTxt,
  );
  resetAll.title = 'Back to the default settings';
  const regrow = h(
    'button',
    {
      type: 'button',
      className: 'act grow',
      title: 'Grow again with a new seed',
      onclick: () => on.regrow(),
    },
    icon('regrow'),
    'Regrow',
  );
  const random = h(
    'button',
    {
      type: 'button',
      className: 'act rand',
      title: 'Surprise me: a new seed, theme, background and shape',
      onclick: () => on.random(),
    },
    icon('die'),
    'Random',
  );
  const embed = h(
    'button',
    {
      type: 'button',
      className: 'act embed',
      title: 'Put this mycelium on your website',
      onclick: () => on.embed(),
    },
    icon('code'),
    'Get the mycelium.js embed code',
  );
  const main = h(
    'div',
    { id: 'mp-main' },
    h('div', { className: 'actions' }, regrow, random, resetAll),
    tablist,
    body,
    embed,
  );
  root.append(
    h(
      'header',
      {},
      h(
        'div',
        { className: 'bar' },
        h(
          'a',
          {
            className: 'wm',
            href: 'https://github.com/ganti/mycelium.js',
            target: '_blank',
            rel: 'noopener',
            title: 'mycelium.js on GitHub',
          },
          'mycelium.js',
          icon('ext'),
          h('span', { className: 'sr', textContent: ' on GitHub (new tab)' }),
        ),
        toggle,
      ),
      h(
        'p',
        { className: 'phone-note' },
        'This playground is not made for mobile devices. You can watch the mycelium here, but to play around you need a bigger screen.',
      ),
    ),
    main,
    h(
      'div',
      { className: 'phone-acts' },
      ib('die', 'Random', () => on.random()),
      ib('firework', 'Burst', () => on.burst()),
    ),
  );
  function setOpen(open: boolean) {
    root.classList.toggle('collapsed', !open);
    main.hidden = !open;
    toggle.setAttribute('aria-expanded', String(open));
    toggle.title = open ? 'Hide settings' : 'Show settings';
  }
  setOpen(!(typeof innerWidth === 'number' && innerWidth < 600));

  const groupEls: { el: HTMLDetailsElement; rows: HTMLElement[] }[] = [];
  const heads: { el: HTMLElement; rows: HTMLElement[] }[] = [];
  for (const [g, title] of GROUPS) {
    // one shared name and the toggle handler: opening a group closes the others
    const d = h(
      'details',
      { open: g === 'look', name: 'mp-group' },
      h('summary', {}, h('span', { textContent: title }), icon('chevron')),
    );
    d.dataset.group = g;
    d.addEventListener('toggle', () => {
      if (d.open) for (const o of groupEls) if (o.el !== d) o.el.open = false;
    });
    const mine: HTMLElement[] = [];
    if (g === 'modulation') {
      d.append(gatebar);
      mine.push(gatebar);
    }
    if (g === 'shape') d.append(growsEl);
    if (g === 'look') {
      d.append(zoomRow);
      mine.push(zoomRow);
    }
    for (const f of FIELDS) {
      if (
        f.group !== g ||
        f.kind === 'color' ||
        f.key === 'autoBursts' ||
        f.key === 'drift' ||
        f.key === 'grows' ||
        f.key === 'targets' ||
        f.key === 'backgroundPattern' ||
        f.key === 'backgroundMotion'
      )
        continue;
      const e = byKey(f.key);
      if (f.section && f.section !== heads.at(-1)?.el.dataset.section) {
        const sh = h('h4', { className: 'sh', textContent: f.section });
        sh.dataset.section = f.section;
        d.append(sh);
        heads.push({ el: sh, rows: [] });
      }
      if (f.section) heads[heads.length - 1].rows.push(e);
      if (f.key === 'growFrom') {
        d.append(placeEl);
        mine.push(placeEl);
        heads[heads.length - 1].rows.push(placeEl);
      }
      d.append(e);
      mine.push(e);
      if (f.key === 'theme') {
        // everything about the background follows the color pickers
        const motion = byKey('backgroundMotion');
        d.append(colorsRow, bgColorsRow, styleRow, motion);
        mine.push(colorsRow, bgColorsRow, styleRow, motion);
      }
    }
    body.append(d);
    groupEls.push({ el: d, rows: mine });
  }

  function layout() {
    root.dataset.tier = String(tier);
    for (const r of rows)
      r.el.hidden =
        r.f.tier > tier ||
        ((r.f.key === 'growFrom' || r.f.key === 'growTo') && tier < 2) ||
        (mode === 'inward' && r.f.key === 'growFrom') ||
        (r.f.key === 'instantNuclei' && lastV.instantBranches !== 1) ||
        // instant branches need no growth speed, unless renewal regrows branches
        ((r.f.key === 'growth' || r.f.key === 'tipSpeed') &&
          lastV.instantBranches === 1 &&
          !(Number(lastV.renewal) > 0)) ||
        (radial &&
          (r.f.key === 'growTo' || (r.f.key === 'spread' && !dragSpread))) ||
        ((r.f.key === 'backgroundPattern' || r.f.key === 'backgroundMotion') &&
          bgColors(lastV).length < 2);
    tSeg.hidden = mode !== 'inward';
    colorsRow.hidden = swatches.every((e) => e.hidden);
    for (const s of heads) {
      s.el.hidden = s.rows.every((e) => e.hidden);
      if (s.el.dataset.section === 'Seed & scale')
        s.el.textContent = tier < 2 ? 'Seed' : 'Seed & scale';
    }
    for (const [i, d] of dots.entries())
      d.hidden = !(i === need && need > tier);
    for (const g of groupEls) g.el.hidden = g.rows.every((e) => e.hidden);
    for (const [i, t] of tabs.entries()) {
      t.setAttribute('aria-selected', String(i === tier));
      t.tabIndex = i === tier ? 0 : -1;
    }
    body.setAttribute('aria-labelledby', tabs[tier].id);
  }

  const api: Panel = {
    el: root,
    get tier() {
      return tier;
    },
    armUndo() {
      clearTimeout(undoT);
      undoT = setTimeout(disarm, 6000);
      resetTxt.textContent = 'Undo';
      resetAll.disabled = false;
    },
    setTier(t) {
      // the open group stays open and where it was on screen; one the new tier hides falls back to Look
      const open = groupEls.find((g) => g.el.open)?.el;
      const top = open?.getBoundingClientRect().top ?? 0;
      tier = t;
      layout();
      if (!open) return;
      if (open.hidden) groupEls[0].el.open = true;
      else body.scrollTop += open.getBoundingClientRect().top - top;
    },
    meter(st) {
      for (let i = 0; i < meters.length; i++) {
        const r = meters[i];
        const q =
          Math.round(st[r.key.slice(4) as keyof ModulationState] * 100) / 100; // the slider step
        if (
          r.s === held ||
          !(driven.has(r.key) || !r.el.classList.contains('set'))
        )
          continue;
        if (r.s.valueAsNumber !== q) {
          r.s.valueAsNumber = q;
          fill(r.s);
        }
        if (r.n !== document.activeElement && r.n.valueAsNumber !== q)
          r.n.value = String(q);
      }
      if (st.burstLock === 0 && lock > 0) burstBtn.title = BURST_TITLE;
      lock = st.burstLock;
      put(0, root, '--lock', lock / LOCKOUT);
      put(1, lamps[0], '--a', st.burst);
      put(2, lamps[1], '--a', st.pulse);
      put(3, lamps[2], '--a', st.flash);
    },
    setDriven(keys) {
      driven = new Set(keys);
      for (const r of rows) r.sync(lastV);
    },
    refresh(v) {
      lastV = v;
      root.style.setProperty(
        '--acc',
        `color-mix(in oklch, ${pickerColor('colors.tip', v)} 75%, white)`,
      );
      if (!dragSpread && typeof v.spread === 'number' && v.spread < 1)
        lastSpread = v.spread;
      else if (Object.keys(v).every(kept)) lastSpread = 0.35; // Reset all
      const m: Mode =
        v.grows === 'inward'
          ? 'inward'
          : (v.spread ?? byField('spread').def) === 1
            ? 'radial'
            : 'toward';
      if (m !== mode) next = 'start';
      mode = m;
      radial = m === 'radial';
      zoom = typeof v.zoom === 'number' ? v.zoom : 1;
      zv.textContent = `${zoom.toFixed(1)}×`;
      zout.setAttribute('aria-disabled', String(zoom <= 1));
      zin.setAttribute('aria-disabled', String(zoom >= 8));
      zreset.hidden = !('zoom' in v);
      for (const r of rows) r.sync(v);
      need = tierFor(v);
      for (const r of growsRadios) r.checked = r.value === mode;
      syncPlace(v);
      atDefault = Object.keys(v).every(kept);
      resetAll.disabled = atDefault && !undoT;
      layout();
    },
    setFooter(el, pick) {
      embed.before(el);
      groupEls
        .find((g) => g.el.dataset.group === 'modulation')
        ?.el.append(pick);
    },
  };
  api.refresh(v0);
  return api;
}
