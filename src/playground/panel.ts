import type { ModulationState } from '../index';
import {
  FIELDS,
  type Field,
  flipY,
  kept,
  overriddenBy,
  pickerColor,
  type Tier,
  themeLabel,
  tierFor,
  type Value,
  type Values,
} from './fields';

export interface PanelEvents {
  change(key: string, value: Value | undefined, final: boolean): void; // undefined = unset
  resetAll(): void;
  undo(): void;
  newSeed(): void;
  regrow(): void;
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
  /** Puts the music line right above Get embed code. */
  setFooter(el: HTMLElement): void;
}

const GROUPS = [
  ['look', 'Look'],
  ['shape', 'Growth'],
  ['modulation', 'Modulation'],
] as const;
const TIERS = ['Simple', 'Advanced', 'Expert'];
const POS = [0, 0.5, 1];
const PLACE = ['top', 'center', 'bottom'];
const PLACE_X = ['left', 'center', 'right'];

// The one icon set: 16px box, stroked in currentColor (stroke styles in index.html).
export const ICONS = {
  regrow:
    '<path d="M8 14V8M8 8C8 5.2 6.2 3.5 3 3.5c0 2.8 1.8 4.5 5 4.5ZM8 10c0-3.3 1.8-5.5 5-5.5 0 3.3-1.8 5.5-5 5.5Z"/>',
  pause: '<path d="M5.5 3.5v9M10.5 3.5v9"/>',
  play: '<path d="M5 3.2v9.6L12.5 8Z" fill="currentColor"/>',
  burst:
    '<path d="M8 1.5v3M8 11.5v3M1.5 8h3M11.5 8h3M3.4 3.4l2.1 2.1M10.5 10.5l2.1 2.1M12.6 3.4l-2.1 2.1M5.5 10.5l-2.1 2.1"/>',
  panel:
    '<rect x="1.75" y="2.75" width="12.5" height="10.5" rx="2"/><path d="M10 2.75v10.5"/>',
  info: '<circle cx="8" cy="8" r="6.25"/><path d="M8 7.25V11"/><circle cx="8" cy="5" r=".8" fill="currentColor" stroke="none"/>',
  reset: '<path d="M3.5 8a4.5 4.5 0 1 0 1.3-3.2L3 6.5M3 3v3.5h3.5"/>',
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
  firework:
    '<circle cx="8" cy="8" r="1.75"/><path d="M8 1.5V4M8 12v2.5M1.5 8H4M12 8h2.5"/><g fill="currentColor" stroke="none"><circle cx="3.6" cy="3.6" r=".9"/><circle cx="12.4" cy="3.6" r=".9"/><circle cx="3.6" cy="12.4" r=".9"/><circle cx="12.4" cy="12.4" r=".9"/></g>',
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
    ? `Default auto (from ${f.key === 'tipSpeed' ? 'Growth speed' : 'Branching'}) · Applies live; back to auto regrows the picture`
    : `Default ${defText(f, unit)} · ${f.live ? 'Applies live' : 'Changing this regrows the picture'}`;
const LOCKOUT = 1.5; // s, the library's burst lockout
const BURST_TITLE = 'Burst (B)';
const ZOOMS = [1, 1.5, 2, 3, 4, 6, 8]; // − / + steps
const fill = (s: HTMLInputElement) =>
  s.style.setProperty(
    '--p',
    String((+s.value - +s.min) / (+s.max - +s.min || 1)),
  );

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
      title: 'What is this?',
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
  ): [HTMLElement, HTMLInputElement[]] => {
    const radios = choices.map((c) => {
      const r = h('input', { type: 'radio', name, value: c });
      r.onchange = () => pick(c);
      return r;
    });
    const el = h(
      'div',
      { className: 'seg', role: 'radiogroup', ariaLabel: label },
      ...radios.map((r) =>
        h('label', {}, r, h('span', { textContent: r.value })),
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
      title: f.key.startsWith('mod.')
        ? 'Double-click: let it move by itself'
        : 'Double-click: back to the default',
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
    const cur = (v: Values) => (f.key in v ? v[f.key] : f.def);
    const [head, pop] = help(id, name, f.help, foot(f, unit));
    const el = h('div', { className: `row ${f.kind}` });
    el.dataset.key = f.key;
    let ctl: Node[] = [];
    let full: Node[] = [];
    let described: HTMLElement[];
    let sync: (v: Values) => void;

    if (f.key === 'drift') {
      const [g, radios] = seg('seg-drift', name, ['still', 'wander'], (c) =>
        emit(f.key, c === 'wander' ? 1 : undefined, true),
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
        placeholder: 'auto',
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
        n.value = shown;
        s.value = String(x ?? f.min);
        fill(s);
        s.setAttribute(
          'aria-valuetext',
          x === undefined ? 'auto' : `${x}${unit && ` ${unit}`}`,
        );
        chip.textContent = driven.has(f.key)
          ? '♪ music'
          : f.key in v
            ? 'held'
            : 'auto';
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
          s,
          ib('die', 'New seed', () => on.newSeed()),
        ),
      ];
      described = [s];
      sync = (v) => {
        shown = String(v.seed);
        s.value = shown;
      };
    } else {
      // pos: 3x3 radio map (tiers 0-1) or x/y sliders (tier 2) on one value; CSS picks by data-tier
      const grid = h('div', {
        role: 'radiogroup',
        className: 'grid',
        ariaLabel: name,
      });
      const cells: [HTMLInputElement, [number, number]][] = [];
      for (const y of POS)
        for (const x of POS) {
          const r = h('input', {
            type: 'radio',
            name: `pos-${f.key}`,
            value: `${x},${y}`,
          });
          r.onchange = () => emit(f.key, [x, y], true);
          cells.push([r, [x, y]]);
          grid.append(
            h(
              'label',
              { title: place(x, y) },
              r,
              h('span', { className: 'sr', textContent: place(x, y) }),
            ),
          );
        }
      const mk = (axis: string): HTMLInputElement =>
        slider({ ...f, min: 0, max: 1, step: 0.01 }, `${name} ${axis}`, () => [
          Number(sx.value),
          flipY(Number(sy.value)),
        ]);
      const sx: HTMLInputElement = mk('x');
      const sy: HTMLInputElement = mk('y');
      const val = h('span', { className: 'val' });
      const where = h('span', { className: 'place' });
      ctl = [val];
      full = [
        grid,
        h(
          'div',
          { className: 'xy' },
          h('span', { textContent: 'x' }),
          sx,
          h('span', { textContent: 'y' }),
          sy,
        ),
        where,
      ];
      described = [grid, sx, sy];
      sync = (v) => {
        const x = cur(v) as [number, number];
        for (const [r, c] of cells) r.checked = same(x, c);
        sx.value = String(x[0]);
        sy.value = String(flipY(x[1]));
        fill(sx);
        fill(sy);
        val.textContent = `${x[0]}, ${flipY(x[1])}`;
        where.textContent = posText(x);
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
        reset.hidden = !set;
        by = overriddenBy(f.key, v);
        const names = by.map(nameOf);
        el.classList.toggle('overridden', by.length > 0);
        over.hidden = by.length === 0;
        overTxt.textContent = `Overridden by ${names.join(' / ')} · `;
        clear.ariaLabel = `Clear ${names.join(' and ')}`;
      },
    };
  }

  function makeSwatch(f: Field): Row {
    const cap =
      f.key === 'colors.background'
        ? 'bg'
        : f.label.replace(/ color$/, '').toLowerCase();
    const s = h('input', { type: 'color', ariaLabel: f.label });
    s.setAttribute('aria-describedby', 'help-colors');
    s.oninput = s.onchange = () => emit(f.key, s.value, true); // live: no regrow field is a color
    const plain = h('span', { className: 'cap', textContent: cap });
    const reset = h(
      'button',
      {
        type: 'button',
        className: 'cap',
        title: 'Back to the theme color',
        ariaLabel: `Reset ${f.label.toLowerCase()}`,
        onclick: () => emit(f.key, undefined, true),
      },
      icon('reset'),
      cap,
    );
    const el = h('div', { className: 'sw' }, s, plain, reset);
    el.dataset.key = f.key;
    return {
      f,
      el,
      sync(v) {
        s.value = pickerColor(f.key as `colors.${'hypha'}`, v);
        s.title = s.value;
        plain.hidden = f.key in v;
        reset.hidden = !(f.key in v);
      },
    };
  }

  // zoom and focus: the zoom row and the picture; auto bursts: link and embed only
  for (const f of FIELDS)
    if (f.group !== 'view' && f.key !== 'autoBursts')
      rows.push(f.kind === 'color' ? makeSwatch(f) : makeRow(f));
  const byKey = (k: string) =>
    rows.find((r) => r.f.key === k)?.el as HTMLElement;
  const swatches = rows
    .filter((r) => r.f.kind === 'color' && r.f.key !== 'colors.background')
    .map((r) => r.el);
  // Background: a normal row (help label, swatch, row reset), not a strip swatch
  const bgSwatch = byKey('colors.background');
  const bgField = byField('colors.background');
  const [bgHead, bgNote] = help(
    'help-background',
    'Background',
    bgField.help,
    'Default from theme · Applies live',
  );
  const bgReset = h(
    'button',
    {
      type: 'button',
      className: 'reset',
      title: 'Back to the theme color',
      ariaLabel: 'Reset background color',
      onclick: () => emit(bgField.key, undefined, true),
    },
    icon('reset'),
  );
  const bgInput = bgSwatch.querySelector('input') as HTMLInputElement;
  const bgRow = h(
    'div',
    { className: 'row color bgrow' },
    bgHead,
    bgInput,
    bgReset,
    bgNote,
  );
  bgRow.dataset.key = 'background';
  const bgRowSync = rows.find((r) => r.f.key === bgField.key) as Row;
  const swatchSync = bgRowSync.sync;
  bgRowSync.sync = (v) => {
    swatchSync(v);
    const set = bgField.key in v;
    bgReset.hidden = !set;
    bgRow.classList.toggle('set', set);
  };

  const [cHead, cPop] = help(
    'help-colors',
    'Colors',
    'Change single colors of the theme: thread, tip (their growing ends), nucleus (the dots streaming inside; bursts use it too) and glow (where threads join or cross). The rest follow the theme; picking a theme resets them.',
    'Default from theme · Applies live',
  );
  const colorsRow = h(
    'div',
    { className: 'row colors' },
    cHead,
    h('div', { className: 'strip' }, ...swatches),
    cPop,
  );
  colorsRow.dataset.key = 'colors';

  // Toward/radial: two radios over the shared spread value.
  // Presets (library y counts from the top): radial from the centre, toward bottom left→top right.
  const [gSeg, growsRadios] = seg(
    'grows',
    'Grows',
    ['toward', 'radial'],
    (m) => {
      const put = (k: string, x: Value) =>
        emit(k, dropDef(byField(k), x), true);
      if (m === 'radial') put('from', [0.5, 0.5]);
      else {
        put('from', [0, 1]);
        put('to', [1, 0]);
      }
      // toward: back to the last spread below 1
      put('spread', m === 'radial' ? 1 : lastSpread);
    },
  );
  gSeg.title =
    'Radial grows out from Start in every direction; toward grows from Start toward a target point. Changing this regrows the picture.';
  const growsEl = h('div', { className: 'row select grows' }, gSeg);
  growsEl.dataset.key = 'grows';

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
    'Magnifies the picture, 1× to 8×, without changing what grows. You can also scroll on the picture to zoom toward the cursor, and click it to pick the point the zoom centres on.',
    'Default 1× · Applies live',
  );
  const zoomRow = h('div', { className: 'row zoomrow' }, zHead, chip, zPop);
  zoomRow.dataset.key = 'zoom';
  const dots = TIERS.map(() =>
    h('span', {
      className: 'dot',
      hidden: true,
      title: 'Has changed settings',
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
  const resetTxt = h('span', { textContent: 'Reset all' });
  const disarm = () => {
    clearTimeout(undoT);
    undoT = undefined;
    resetTxt.textContent = 'Reset all';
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
  resetAll.title =
    'Back to the default settings (keeps the seed and the music)';
  const regrow = h(
    'button',
    {
      type: 'button',
      className: 'act grow',
      title: 'Grow a new mycelium: new seed and starting tips',
      onclick: () => on.regrow(),
    },
    icon('regrow'),
    'Regrow',
  );
  const embed = h(
    'button',
    {
      type: 'button',
      className: 'act embed',
      title:
        'Get the code to put this mycelium, with every setting, on your website',
      onclick: () => on.embed(),
    },
    icon('code'),
    'Get embed code',
  );
  const main = h(
    'div',
    { id: 'mp-main' },
    h('div', { className: 'actions' }, regrow, resetAll),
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
      ib('die', 'New seed', () => on.newSeed()),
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
    for (const f of FIELDS) {
      if (
        f.group !== g ||
        f.kind === 'color' ||
        f.key === 'to' ||
        f.key === 'autoBursts'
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
      if (f.key === 'from') {
        d.append(h('div', { className: 'pair' }, e, byKey('to')));
        heads[heads.length - 1].rows.push(byKey('to'));
      } else d.append(e);
      mine.push(e);
      if (f.key === 'theme') {
        d.append(bgRow, colorsRow);
        mine.push(bgRow, colorsRow);
      }
    }
    if (g === 'look') {
      d.append(zoomRow);
      mine.push(zoomRow);
    }
    body.append(d);
    groupEls.push({ el: d, rows: mine });
  }

  function layout() {
    root.dataset.tier = String(tier);
    for (const r of rows)
      r.el.hidden =
        r.f.tier > tier ||
        (radial && (r.f.key === 'to' || (r.f.key === 'spread' && !dragSpread)));
    colorsRow.hidden = swatches.every((e) => e.hidden);
    bgRow.hidden = bgSwatch.hidden;
    byKey('from').classList.toggle('alone', radial);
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
      radial = (v.spread ?? byField('spread').def) === 1;
      zoom = typeof v.zoom === 'number' ? v.zoom : 1;
      zv.textContent = `${zoom.toFixed(1)}×`;
      zout.setAttribute('aria-disabled', String(zoom <= 1));
      zin.setAttribute('aria-disabled', String(zoom >= 8));
      zreset.hidden = !('zoom' in v);
      for (const r of rows) r.sync(v);
      need = tierFor(v);
      growsRadios[0].checked = !radial;
      growsRadios[1].checked = radial;
      atDefault = Object.keys(v).every(kept);
      resetAll.disabled = atDefault && !undoT;
      layout();
    },
    setFooter(el) {
      embed.before(el);
    },
  };
  api.refresh(v0);
  return api;
}
