// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest';
import { NEUTRAL_STATE } from '../sim/modulation';
import { pickerColor, type Values } from './fields';
import { createPanel } from './panel';
import { BASE } from './themes';

const ev = () => ({
  change: vi.fn(),
  resetAll: vi.fn(),
  undo: vi.fn(),
  newSeed: vi.fn(),
  regrow: vi.fn(),
  random: vi.fn(),
  burst: vi.fn(),
  gate: vi.fn(),
  openDaw: vi.fn(),
  embed: vi.fn(),
});
const row = (p: { el: HTMLElement }, k: string) =>
  p.el.querySelector(`[data-key="${k}"]`) as HTMLElement;
const shown = (e: HTMLElement | null): boolean => {
  for (let n = e; n; n = n.parentElement) if (n.hidden) return false;
  return !!e;
};
const btn = (p: { el: HTMLElement }, label: string) =>
  [...p.el.querySelectorAll('button')].find(
    (b) => b.ariaLabel === label,
  ) as HTMLButtonElement;
const radio = (p: { el: HTMLElement }, sel: string) =>
  p.el.querySelector(sel) as HTMLInputElement;
const cell = (p: { el: HTMLElement }, x: number, y: number) =>
  p.el.querySelectorAll<HTMLButtonElement>('.grid button')[y * 3 + x];
const pick = (p: { el: HTMLElement }, sel: string) =>
  radio(p, sel).dispatchEvent(new Event('change'));
const TOWARD: Values = {
  seed: 1,
  growFrom: [0, 1],
  growTo: [1, 0],
  spread: 0.35,
};

describe('panel F structure', () => {
  const titles = (p: { el: HTMLElement }) =>
    [...p.el.querySelectorAll('summary')].map((x) => x.textContent);
  const heads = (p: { el: HTMLElement }) =>
    [...p.el.querySelectorAll('h4.sh')]
      .filter((x) => shown(x as HTMLElement))
      .map((x) => x.textContent);
  it('has Look, Growth and Modulation, one open at a time', () => {
    const p = createPanel({ seed: 1 }, ev(), 2);
    expect(titles(p)).toEqual(['Look', 'Growth', 'Modulation']);
    const [look, growth] = p.el.querySelectorAll('details');
    growth.open = true;
    growth.dispatchEvent(new Event('toggle'));
    expect(look.open).toBe(false);
  });
  it('splits Growth into sections per level', () => {
    const p = createPanel(
      { seed: 1, growFrom: [0, 1], growTo: [1, 0], spread: 0.35 },
      ev(),
      2,
    );
    expect(heads(p)).toEqual(['Shape', 'Speed', 'Branches', 'Seed & scale']);
    p.setTier(1);
    expect(heads(p)).toEqual(['Shape', 'Speed', 'Branches', 'Seed']);
    p.setTier(0);
    expect(heads(p)).toEqual(['Shape', 'Speed', 'Branches', 'Seed']);
  });
  it('one grid: Grow from and Grow to share it, no captions', () => {
    const p = createPanel(
      { seed: 1, growFrom: [0, 1], growTo: [1, 0], spread: 0.35 },
      ev(),
      0,
    );
    const g = p.el.querySelectorAll('details')[1];
    expect(g.querySelectorAll('.grid')).toHaveLength(1);
    expect(p.el.querySelector('.place')).toBeNull();
    expect(shown(row(p, 'growFrom'))).toBe(false);
    expect(shown(row(p, 'growTo'))).toBe(false);
    expect(shown(row(p, 'spread'))).toBe(true);
    const grid = g.querySelector('.grid') as HTMLElement;
    expect(grid.role).toBe('group');
    expect(grid.ariaLabel).toBe('Grow from and Grow to, next: Grow from');
    const names = [...grid.querySelectorAll('button')].map((b) => b.ariaLabel);
    expect(names[6]).toBe('bottom left, Grow from');
    expect(names[2]).toBe('top right, Grow to');
    expect(names[4]).toBe('center');
  });
  it('Grows is the first row of Growth, without a label', () => {
    const p = createPanel({ seed: 1 }, ev(), 0);
    const g = p.el.querySelectorAll('details')[1];
    const first = g.querySelector(':scope > :not(summary)') as HTMLElement;
    expect(first.dataset.key).toBe('grows');
    expect(first.querySelector('.lbl')).toBeNull();
    expect(first.querySelector('[role=radiogroup]')?.ariaLabel).toBe('Grows');
  });
  it('Modulation opens with three plain trigger buttons', () => {
    const p = createPanel({ seed: 1 }, ev(), 0);
    const m = p.el.querySelectorAll('details')[2];
    const first = m.querySelector(':scope > :not(summary)') as HTMLElement;
    expect(first.classList.contains('gatebar')).toBe(true);
    const b = [...first.querySelectorAll('button')];
    expect(b.map((x) => x.textContent)).toEqual(['Burst', 'Pulse', 'Flash']);
    expect(b.map((x) => x.title)).toEqual([
      'Burst (B)',
      'Pulse (P)',
      'Flash (F)',
    ]);
    expect(p.el.querySelector('kbd')).toBeNull();
    expect(row(p, 'autoBursts')).toBeNull();
  });
  it('Modulation shows the same rows on every level: Density after Flow, no Drift', () => {
    const p = createPanel({ seed: 1 }, ev(), 0);
    const m = p.el.querySelectorAll('details')[2];
    for (const t of [0, 1, 2] as const) {
      p.setTier(t);
      expect(
        [...m.querySelectorAll(':scope > .row')]
          .filter((r) => !(r as HTMLElement).hidden)
          .map((r) => (r as HTMLElement).dataset.key),
      ).toEqual([
        'mod.flow',
        'density',
        'mod.glow',
        'mod.hue',
        'mod.swell',
        'mod.cluster',
      ]);
    }
    expect(row(p, 'drift')).toBeNull();
  });
  it('Instant branches hide the speed rows and show Instant nuclei', () => {
    const p = createPanel({ seed: 1 }, ev(), 2);
    const hidden = (k: string) => row(p, k).hidden;
    expect([hidden('growth'), hidden('tipSpeed')]).toEqual([false, false]);
    expect(hidden('instantNuclei')).toBe(true);
    p.refresh({ seed: 1, instantBranches: 1 });
    expect([hidden('growth'), hidden('tipSpeed')]).toEqual([true, true]);
    expect(hidden('instantNuclei')).toBe(false);
    p.refresh({ seed: 1, instantBranches: 1, renewal: 0.3 }); // regrowth still grows
    expect([hidden('growth'), hidden('tipSpeed')]).toEqual([false, false]);
  });
  it('Instant branches: instant sets it, grow clears it', () => {
    const e = ev();
    const p = createPanel({ seed: 1 }, e, 0);
    const pick = (c: string) =>
      radio(p, `input[name=seg-instantBranches][value=${c}]`).dispatchEvent(
        new Event('change'),
      );
    pick('instant');
    expect(e.change).toHaveBeenLastCalledWith('instantBranches', 1, true);
    pick('grow');
    expect(e.change).toHaveBeenLastCalledWith(
      'instantBranches',
      undefined,
      true,
    );
  });
  it('dots the tab that shows hidden set values', () => {
    const p = createPanel({ seed: 1 }, ev(), 0);
    p.refresh({ seed: 1, tipSpeed: 80 });
    const dot = () =>
      [...p.el.querySelectorAll('[role=tab]')].map(
        (t) => !(t.querySelector('.dot') as HTMLElement).hidden,
      );
    expect(dot()).toEqual([false, false, true]);
    p.setTier(2);
    expect(dot()).toEqual([false, false, false]);
  });
  it('Simple: Zoom, then Theme without a reset; the background is not on Simple', () => {
    const p = createPanel({ seed: 1, theme: 'green' }, ev(), 0);
    const look = p.el.querySelector('details[data-group=look]') as HTMLElement;
    const keys = [...look.querySelectorAll(':scope > [data-key]')]
      .filter((e) => shown(e as HTMLElement))
      .map((e) => (e as HTMLElement).dataset.key);
    expect(keys).toEqual(['zoom', 'theme']);
    expect(shown(row(p, 'theme').querySelector('.reset') as HTMLElement)).toBe(
      false,
    );
  });
  it('Background: four buckets under the colors; 2–4 colors show Background pattern and motion', () => {
    const e = ev();
    const p = createPanel({ seed: 1 }, e, 1);
    const look = p.el.querySelector('details[data-group=look]') as HTMLElement;
    const keys = () =>
      [...look.querySelectorAll(':scope > [data-key]')]
        .filter((x) => shown(x as HTMLElement))
        .map((x) => (x as HTMLElement).dataset.key);
    expect(keys()).toEqual([
      'zoom',
      'theme',
      'colors',
      'background',
      'backgroundPattern',
      'backgroundMotion',
    ]);
    expect(row(p, 'colors').querySelector('button.lbl')?.textContent).toBe(
      'Mycelium colors',
    );
    const strip = row(p, 'background');
    expect(strip.querySelector('button.lbl')?.textContent).toBe(
      'Background colors',
    );
    const slots = () => [...strip.querySelectorAll('.sw')] as HTMLElement[];
    const filled = () =>
      slots()
        .filter((x) => x.className === 'sw')
        .map((x) => (x.querySelector('input') as HTMLInputElement).value);
    // Classic's ground: four colors, captioned by their place from deep to light
    expect(slots()).toHaveLength(4);
    expect(filled()).toEqual(BASE.cyan.background);
    expect(slots().map((x) => x.querySelector('.cap')?.textContent)).toEqual([
      'deep',
      'dark',
      'mid',
      'light',
    ]);
    expect(strip.querySelector('.reset, button.cap')).toBeNull(); // no reset icons
    const c = slots()[0].querySelector('input') as HTMLInputElement;
    c.value = '#102010';
    c.dispatchEvent(new Event('input'));
    expect(e.change).toHaveBeenLastCalledWith(
      'colors.background',
      ['#102010', ...BASE.cyan.background.slice(1)].join(','),
      true,
    );
    // × removes any one; down to one color it is plain, and pattern and motion go
    (slots()[1].querySelector('.bgdel') as HTMLButtonElement).click();
    expect(e.change).toHaveBeenLastCalledWith(
      'colors.background',
      [0, 2, 3].map((i) => BASE.cyan.background[i]).join(','),
      true,
    );
    p.refresh({ seed: 1, 'colors.background': '#221100' });
    expect(filled()).toEqual(['#221100']);
    expect(slots()[0].querySelector('.cap')?.textContent).toBe('background');
    expect(slots().filter((x) => x.classList.contains('empty'))).toHaveLength(
      3,
    );
    expect(keys()).toEqual(['zoom', 'theme', 'colors', 'background']);
    // the last one removed: transparent
    (slots()[0].querySelector('.bgdel') as HTMLButtonElement).click();
    expect(e.change).toHaveBeenLastCalledWith(
      'colors.background',
      'transparent',
      true,
    );
    p.refresh({ seed: 1, 'colors.background': 'transparent' });
    // none: the first bucket shows the transparency, captioned background
    expect(slots().map((x) => x.className)).toEqual([
      'sw none',
      'sw empty',
      'sw empty',
      'sw empty',
    ]);
    expect(slots()[0].querySelector('.cap')?.textContent).toBe('background');
    // transparent is no color: its bucket has the + like the empty ones
    expect(slots().every((x) => x.querySelector('svg'))).toBe(true);
    // an empty bucket adds its pick at the end
    const add = slots()[2].querySelector('input') as HTMLInputElement;
    add.value = '#334455';
    add.dispatchEvent(new Event('change'));
    expect(e.change).toHaveBeenLastCalledWith(
      'colors.background',
      '#334455',
      true,
    );
    // the pattern
    p.refresh({ seed: 1 });
    radio(p, 'input[name=backgroundPattern][value=lamp]').dispatchEvent(
      new Event('change'),
    );
    expect(e.change).toHaveBeenLastCalledWith(
      'backgroundPattern',
      'lamp',
      true,
    );
  });
  it('Background motion reads none at 0', () => {
    const p = createPanel({ seed: 1, backgroundMotion: 0 }, ev(), 1);
    const n = row(p, 'backgroundMotion').querySelector(
      '.val',
    ) as HTMLInputElement;
    expect(n.value).toBe('');
    expect(n.placeholder).toBe('none');
    expect(
      row(p, 'backgroundMotion')
        .querySelector('input[type=range]')
        ?.getAttribute('aria-valuetext'),
    ).toBe('none');
  });
});

describe('panel F rows', () => {
  const help = (p: { el: HTMLElement }, k: string) =>
    row(p, k).querySelector('.lbl') as HTMLButtonElement;
  it('labels open the help under the row, one at a time; Esc closes', () => {
    const p = createPanel({ seed: 1 }, ev(), 2);
    document.body.append(p.el);
    expect(p.el.querySelector('.info, [popover]')).toBeNull();
    help(p, 'growth').click();
    const note = p.el.querySelector('#help-growth') as HTMLElement;
    expect(note.hidden).toBe(false);
    expect(note.textContent).toContain('How fast the threads grow');
    expect(note.textContent).toContain('Default 0.1');
    expect(help(p, 'growth').getAttribute('aria-expanded')).toBe('true');
    help(p, 'branching').click();
    expect(note.hidden).toBe(true);
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    expect((p.el.querySelector('#help-branching') as HTMLElement).hidden).toBe(
      true,
    );
    p.el.remove();
  });
  it('CV rows say auto, held or music', () => {
    const p = createPanel({ seed: 1 }, ev(), 0);
    const st = () => row(p, 'mod.glow').querySelector('.st')?.textContent;
    expect(st()).toBe('auto');
    p.refresh({ seed: 1, 'mod.glow': 0.3 });
    expect(st()).toBe('held');
    p.setDriven(['mod.glow']);
    expect(st()).toBe('♪ music');
    p.meter({ ...NEUTRAL_STATE, glow: 0.8 });
    const r = row(p, 'mod.glow');
    expect(
      (r.querySelector('input[type=range]') as HTMLInputElement).value,
    ).toBe('0.8');
    expect((r.querySelector('.val') as HTMLInputElement).value).toBe('0.8');
    p.setDriven([]);
    expect(st()).toBe('held');
  });
  it('the Density row says music only while music drives it', () => {
    const p = createPanel({ seed: 1 }, ev(), 0);
    const chip = () => row(p, 'density').querySelector('.st') as HTMLElement;
    expect(chip().hidden).toBe(true);
    p.setDriven(['density']);
    expect(chip().hidden).toBe(false);
    expect(chip().textContent).toBe('♪ music');
    expect(row(p, 'density').classList.contains('driven')).toBe(true);
    p.setDriven([]);
    expect(chip().hidden).toBe(true);
  });
  it('a free CV shows its live value as a number', () => {
    const p = createPanel({ seed: 1 }, ev(), 0);
    p.meter({ ...NEUTRAL_STATE, flow: 0.42 });
    expect(
      (row(p, 'mod.flow').querySelector('.val') as HTMLInputElement).value,
    ).toBe('0.42');
  });
  it('the meter leaves Density alone', () => {
    const p = createPanel({ seed: 1 }, ev(), 1);
    const d = row(p, 'density').querySelector(
      'input[type=range]',
    ) as HTMLInputElement;
    const before = d.value;
    p.meter({ ...NEUTRAL_STATE });
    expect(d.value).toBe(before);
  });
  it('Enter and Esc leave a number field', () => {
    const p = createPanel({ seed: 1 }, ev(), 1);
    document.body.append(p.el);
    for (const key of ['Enter', 'Escape']) {
      const i = row(p, 'seed').querySelector('input') as HTMLInputElement;
      i.focus();
      i.dispatchEvent(new KeyboardEvent('keydown', { key }));
      expect(document.activeElement).not.toBe(i);
    }
    p.el.remove();
  });
});

describe('one-line slider rows', () => {
  it('slider rows have no reset button; Start and Theme keep theirs', () => {
    const p = createPanel({ seed: 1, growth: 0.3, 'mod.glow': 0.2 }, ev(), 2);
    expect(row(p, 'growth').querySelector('.reset')).toBeNull();
    expect(row(p, 'mod.glow').querySelector('.reset')).toBeNull();
    expect(row(p, 'growFrom').querySelector('.reset')).not.toBeNull();
    expect(row(p, 'theme').querySelector('.reset')).not.toBeNull();
  });
  it('a double-click on a slider sends it back to its default', () => {
    const e = ev();
    const p = createPanel({ seed: 1, growth: 0.3, 'mod.glow': 0.2 }, e, 2);
    for (const k of ['growth', 'mod.glow']) {
      const s = row(p, k).querySelector(
        'input[type=range]',
      ) as HTMLInputElement;
      s.dispatchEvent(new MouseEvent('dblclick'));
      expect(e.change).toHaveBeenLastCalledWith(k, undefined, true);
    }
  });
});

describe('panel accent', () => {
  it('takes the accent from the theme tip color; a set tip color wins', () => {
    const p = createPanel({ seed: 1, theme: 'green' }, ev(), 0);
    const acc = () => p.el.style.getPropertyValue('--acc');
    expect(acc()).toBe(
      `color-mix(in oklch, ${pickerColor('colors.tip', { seed: 1, theme: 'green' })} 75%, white)`,
    );
    p.refresh({ seed: 1, theme: 'green', 'colors.tip': '#123456' });
    expect(acc()).toBe('color-mix(in oklch, #123456 75%, white)');
  });
});

describe('panel', () => {
  it('boots on the level that shows every set value', () => {
    expect(createPanel({ seed: 1, tipSpeed: 80 }, ev()).tier).toBe(2);
    expect(createPanel({ seed: 1 }, ev()).tier).toBe(0);
  });
  it('Reset all offers Undo for 6 s', () => {
    vi.useFakeTimers();
    const e = ev();
    const p = createPanel({ seed: 1, growth: 0.2 }, e);
    const r = p.el.querySelectorAll('.actions button')[2] as HTMLButtonElement;
    r.click();
    expect(e.resetAll).toHaveBeenCalledOnce();
    p.armUndo();
    p.refresh({ seed: 1 });
    expect(r.textContent).toBe('Undo');
    expect(r.disabled).toBe(false);
    r.click();
    expect(e.undo).toHaveBeenCalledOnce();
    expect(e.resetAll).toHaveBeenCalledOnce();
    p.armUndo();
    vi.advanceTimersByTime(6000);
    expect(r.textContent).toBe('Reset');
    expect(r.disabled).toBe(true);
    vi.useRealTimers();
  });

  it('simple tier hides advanced rows', () => {
    const p = createPanel({ seed: 1 }, ev(), 0);
    expect(shown(row(p, 'theme'))).toBe(true);
    expect(shown(row(p, 'tipSpeed'))).toBe(false);
    expect(shown(row(p, 'renewal'))).toBe(false);
  });
  it('opens only the Look group; all groups share one accordion name', () => {
    const p = createPanel({ seed: 1 }, ev(), 2);
    const ds = [...p.el.querySelectorAll('details')];
    expect(ds.map((d) => d.open)).toEqual([true, false, false]);
    expect(new Set(ds.map((d) => d.name))).toEqual(new Set(['mp-group']));
  });
  it('setFooter puts the music line above Get embed code, pick at the end of Modulation', () => {
    const p = createPanel({ seed: 1 }, ev(), 2);
    const el = document.createElement('div');
    const pick = document.createElement('button');
    p.setFooter(el, pick);
    const next = el.nextElementSibling as HTMLElement;
    expect(next.tagName).toBe('BUTTON');
    expect(next.textContent).toBe('Get the mycelium.js embed code');
    const mod = p.el.querySelector('details[data-group="modulation"]');
    expect(mod?.lastElementChild).toBe(pick);
  });
  it('the open group stays open across tiers', () => {
    const p = createPanel({ seed: 1 }, ev(), 2);
    const ds = [...p.el.querySelectorAll('details')];
    const only = (i: number) => {
      for (const [j, d] of ds.entries()) d.open = i === j;
    };
    only(1);
    p.setTier(0);
    expect(ds.map((d) => d.open)).toEqual([false, true, false]);
  });
  it('expert shows tipSpeed as auto', () => {
    const p = createPanel({ seed: 1 }, ev(), 0);
    p.setTier(2);
    expect(shown(row(p, 'tipSpeed'))).toBe(true);
    const val = row(p, 'tipSpeed').querySelector('.val') as HTMLInputElement;
    expect(val.value).toBe('');
    expect(val.placeholder).toBe('auto');
  });
  it('value field commits clamped, reverts on bad input and Esc', () => {
    const e = ev();
    const p = createPanel({ seed: 1 }, e, 2);
    const n = row(p, 'tips').querySelector('.val') as HTMLInputElement;
    n.value = '40';
    n.dispatchEvent(new Event('change'));
    expect(e.change).toHaveBeenLastCalledWith('tips', 16, true);
    n.value = '7';
    n.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    expect(n.value).toBe('5');
  });
  it('reset of a set field emits undefined', () => {
    const e = ev();
    const p = createPanel({ seed: 1, growFrom: [0, 1] }, e, 0);
    (row(p, 'growFrom').querySelector('.reset') as HTMLElement).click();
    expect(e.change).toHaveBeenCalledWith('growFrom', undefined, true);
  });
  it('row reset and panel toggle have accessible names', () => {
    const p = createPanel({ seed: 1, growFrom: [0, 1] }, ev(), 0);
    expect(
      (row(p, 'growFrom').querySelector('.reset') as HTMLElement).ariaLabel,
    ).toMatch(/^Reset .+/);
    const t = btn(p, 'Settings');
    expect(t.getAttribute('aria-expanded')).toBe('true');
    t.click();
    expect(t.getAttribute('aria-expanded')).toBe('false');
    expect(p.el.classList.contains('collapsed')).toBe(true);
  });
  it('the label is the help button and describes its input', () => {
    const p = createPanel({ seed: 1 }, ev(), 0);
    const i = row(p, 'growth').querySelector('.lbl') as HTMLElement;
    expect(i.textContent).toBe('Growth speed');
    const id = i.getAttribute('aria-controls') as string;
    expect(p.el.querySelector(`#${id}`)?.classList.contains('hlp')).toBe(true);
    expect(
      row(p, 'growth')
        .querySelector('input[type=range]')
        ?.getAttribute('aria-describedby'),
    ).toBe(id);
    expect(row(p, 'spread').textContent).toContain(
      'Changing it regrows the picture',
    );
    expect(row(p, 'tipSpeed').textContent).toContain(
      'Default: follows Growth speed',
    );
  });
  it('notes an overriding field', () => {
    const e = ev();
    const p = createPanel({ seed: 1 }, e, 0);
    p.refresh({ seed: 1, tipSpeed: 80 });
    expect(row(p, 'growth').textContent).toContain('Overridden by Tip speed');
    (row(p, 'growth').querySelector('.over button') as HTMLElement).click();
    expect(e.change).toHaveBeenCalledWith('tipSpeed', undefined, true);
  });
  it('spread 1 shows radial and hides to and spread', () => {
    const p = createPanel({ seed: 1 }, ev(), 1);
    p.refresh({ seed: 1, spread: 1 });
    expect(radio(p, 'input[name=grows][value=radial]').checked).toBe(true);
    expect(shown(row(p, 'growTo'))).toBe(false);
    expect(shown(row(p, 'spread'))).toBe(false);
  });
  it('Grows presets: radial from the centre, toward bottom left to top right', () => {
    const e = ev();
    const p = createPanel({ seed: 1 }, e, 1);
    expect(radio(p, 'input[name=grows][value=radial]').checked).toBe(true);
    radio(p, 'input[name=grows][value=toward]').dispatchEvent(
      new Event('change'),
    );
    expect(e.change.mock.calls).toEqual([
      ['growFrom', [0, 1], true],
      ['growTo', [1, 0], true],
      ['spread', 0.35, true],
    ]);
    e.change.mockClear();
    p.refresh({ seed: 1, growFrom: [0, 1], growTo: [1, 0], spread: 0.35 });
    radio(p, 'input[name=grows][value=radial]').dispatchEvent(
      new Event('change'),
    );
    expect(e.change.mock.calls).toEqual([
      ['growFrom', undefined, true], // the defaults: radial from the centre
      ['spread', undefined, true],
    ]);
  });
  it('every level shows the seed with a dice that reshuffles it', () => {
    const e = ev();
    const p = createPanel({ seed: 1 }, e, 0);
    expect(shown(row(p, 'tips'))).toBe(true);
    for (const t of [0, 1, 2] as const) {
      p.setTier(t);
      expect(shown(row(p, 'seed'))).toBe(true);
    }
    btn(p, 'New seed').click();
    expect(e.newSeed).toHaveBeenCalledOnce();
    // the die comes first, so the field ends on the panel's right edge
    expect(row(p, 'seed').querySelector('.seedw')?.firstElementChild).toBe(
      btn(p, 'New seed'),
    );
  });
  it('toward restores the last spread below 1', () => {
    const e = ev();
    const p = createPanel({ seed: 1 }, e, 1);
    p.refresh({ seed: 1, spread: 0.6 });
    radio(p, 'input[name=grows][value=radial]').dispatchEvent(
      new Event('change'),
    );
    p.refresh({ seed: 1, spread: 1 });
    radio(p, 'input[name=grows][value=toward]').dispatchEvent(
      new Event('change'),
    );
    expect(e.change).toHaveBeenLastCalledWith('spread', 0.6, true);
  });
  it('shows edited when a color is set; grid emits library y', () => {
    const e = ev();
    const p = createPanel({ seed: 1, 'colors.join': '#ff8800' }, e, 0);
    expect(shown(row(p, 'theme').querySelector('.edited'))).toBe(true);
    cell(p, 0, 0).click();
    expect(e.change).toHaveBeenLastCalledWith('growFrom', [0, 0], true);
  });
  it('only the theme row shows edited; themes read as words', () => {
    const p = createPanel({ seed: 1, 'colors.join': '#ff8800' }, ev(), 1);
    expect(shown(row(p, 'tips').querySelector('.edited'))).toBe(false);
    const o = row(p, 'theme').querySelector(
      'option[value=amber_bone]',
    ) as HTMLOptionElement;
    expect(o.textContent).toBe('Amber bone');
  });
  it('keeps Spread visible while dragged to 1, hides after release', () => {
    const p = createPanel({ seed: 1 }, ev(), 1);
    const s = row(p, 'spread').querySelector(
      'input[type=range]',
    ) as HTMLInputElement;
    s.value = '1';
    s.dispatchEvent(new Event('input'));
    p.refresh({ seed: 1, spread: 1 });
    expect(shown(row(p, 'spread'))).toBe(true);
    s.dispatchEvent(new Event('change'));
    p.refresh({ seed: 1, spread: 1 });
    expect(shown(row(p, 'spread'))).toBe(false);
    expect(radio(p, 'input[name=grows][value=radial]').checked).toBe(true);
  });
  it('no regrow marks; color applies on input', () => {
    const e = ev();
    const p = createPanel({ seed: 1 }, e, 1);
    expect(p.el.querySelector('.regrow, .legend')).toBeNull();
    const c = row(p, 'colors.hypha').querySelector('input') as HTMLInputElement;
    c.dispatchEvent(new Event('input'));
    expect(e.change).toHaveBeenCalledWith('colors.hypha', c.value, true);
  });
  it('the header has the wordmark and the toggle; Regrow, Random and Reset all sit over the tabs', () => {
    const e = ev();
    const p = createPanel({ seed: 1 }, e, 2);
    expect(p.el.querySelectorAll('header button').length).toBe(1);
    const acts = [...p.el.querySelectorAll('.actions button')];
    expect(acts.map((b) => b.textContent)).toEqual([
      'Regrow',
      'Random',
      'Reset',
    ]);
    expect(p.el.querySelector('.actions')?.nextElementSibling).toBe(
      p.el.querySelector('.tabs'),
    );
    (acts[0] as HTMLButtonElement).click();
    expect(e.regrow).toHaveBeenCalledOnce();
    (acts[1] as HTMLButtonElement).click();
    expect(e.random).toHaveBeenCalledOnce();
    const a = p.el.querySelector('a.wm') as HTMLAnchorElement;
    expect(a.href).toBe('https://github.com/ganti/mycelium.js');
    expect(a.target).toBe('_blank');
    expect(p.el.querySelector('header .phone-note')?.textContent).toBe(
      'This playground is not made for mobile devices. You can watch the mycelium here, but to play around you need a bigger screen.',
    );
    const phone = [...p.el.querySelectorAll('.phone-acts button')];
    expect(phone.map((b) => b.ariaLabel)).toEqual(['Random', 'Burst']);
    (phone[0] as HTMLButtonElement).click();
    (phone[1] as HTMLButtonElement).click();
    expect(e.random).toHaveBeenCalledTimes(2);
    expect(e.burst).toHaveBeenCalledOnce();
  });
  it('zoom row sits in Look, steps, resets, and shows the value', () => {
    const e = ev();
    const p = createPanel({ seed: 1 }, e, 2);
    expect(row(p, 'zoom').closest('details')?.textContent).toMatch(/^Look/);
    expect(btn(p, 'Zoom out').getAttribute('aria-disabled')).toBe('true');
    btn(p, 'Zoom out').click();
    expect(e.change).not.toHaveBeenCalled();
    btn(p, 'Zoom in').click();
    expect(e.change).toHaveBeenLastCalledWith('zoom', 1.5, true);
    p.refresh({ seed: 1, zoom: 2.4 });
    expect(p.el.querySelector('.zv')?.textContent).toBe('2.4×');
    btn(p, 'Zoom out').click();
    expect(e.change).toHaveBeenLastCalledWith('zoom', 2, true);
    btn(p, 'Reset zoom to 1×').click();
    expect(e.change).toHaveBeenLastCalledWith('zoom', undefined, true);
  });
  it('tabs: arrow keys move the tier; Reset all is off with only the seed', () => {
    const e = ev();
    const p = createPanel({ seed: 1 }, e, 2);
    const list = p.el.querySelector('.tabs') as HTMLElement;
    list.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight' }));
    expect(p.tier).toBe(0);
    list.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft' }));
    expect(p.tier).toBe(2);
    const r = p.el.querySelectorAll('.actions button')[2] as HTMLButtonElement;
    expect(r.disabled).toBe(true);
    p.refresh({ seed: 1, growth: 0.2 });
    expect(r.disabled).toBe(false);
    r.click();
    expect(e.resetAll).toHaveBeenCalledOnce();
  });
  it('gate keys are ignored in text inputs, not on sliders', () => {
    const e = ev();
    const p = createPanel({ seed: 1 }, e, 0);
    document.body.append(p.el);
    const key = (t: Element, k: string, metaKey = false) =>
      t.dispatchEvent(
        new KeyboardEvent('keydown', { key: k, bubbles: true, metaKey }),
      );
    const n = row(p, 'mod.flow').querySelector('.val') as HTMLInputElement;
    n.focus();
    key(n, 'p');
    expect(e.gate).not.toHaveBeenCalled();
    const s = row(p, 'mod.flow').querySelector(
      'input[type=range]',
    ) as HTMLInputElement;
    s.focus();
    key(s, 'p');
    expect(e.gate).toHaveBeenCalledWith('pulse');
    s.blur();
    key(document.body, 'b', true);
    expect(e.burst).not.toHaveBeenCalled();
    key(document.body, 'b');
    expect(e.burst).toHaveBeenCalledOnce();
    key(document.body, 'd');
    expect(e.openDaw).toHaveBeenCalledOnce();
    p.el.remove();
  });
  it('the Embed button calls on.embed', () => {
    const e = ev();
    const p = createPanel({ seed: 1 }, e, 0);
    [...p.el.querySelectorAll('button')]
      .find((b) => b.textContent === 'Get the mycelium.js embed code')
      ?.click();
    expect(e.embed).toHaveBeenCalledOnce();
    p.el.remove();
  });
  it('a held CV slider is not moved by the meter', () => {
    const p = createPanel({ seed: 1 }, ev(), 0);
    const s = row(p, 'mod.flow').querySelector(
      'input[type=range]',
    ) as HTMLInputElement;
    p.meter({ ...NEUTRAL_STATE, flow: 0.3 });
    s.dispatchEvent(new Event('pointerdown'));
    p.meter({ ...NEUTRAL_STATE, flow: 0.8 });
    expect(s.value).toBe('0.3');
    document.dispatchEvent(new Event('pointerup'));
    p.meter({ ...NEUTRAL_STATE, flow: 0.8 });
    expect(s.value).toBe('0.8');
  });
  it('burst ring follows burstLock; a press while locked shakes', () => {
    const e = ev();
    const p = createPanel({ seed: 1 }, e, 0);
    p.meter({ ...NEUTRAL_STATE, burstLock: 0.75 });
    expect(p.el.style.getPropertyValue('--lock')).toBe('0.5');
    const b = p.el.querySelector('.gate') as HTMLButtonElement;
    b.click();
    expect(b.classList.contains('shake')).toBe(true);
    expect(b.title).toBe('next in 0.8 s');
    p.meter({ ...NEUTRAL_STATE });
    expect(p.el.style.getPropertyValue('--lock')).toBe('0');
  });
  it('a burst lights the burst lamp', () => {
    const p = createPanel({ seed: 1 }, ev(), 0);
    p.meter({ ...NEUTRAL_STATE, burst: 0.8 });
    expect(p.el.querySelector('.gate .lamp')?.getAttribute('style')).toContain(
      '0.8',
    );
  });
  it('an unset CV follows the readout; a pinned one does not', () => {
    const p = createPanel({ seed: 1, 'mod.glow': 0.2 }, ev(), 0);
    const r = (k: string) =>
      row(p, k).querySelector('input[type=range]') as HTMLInputElement;
    p.meter({ ...NEUTRAL_STATE, flow: 0.8, glow: 0.9 });
    expect(r('mod.flow').value).toBe('0.8');
    expect(r('mod.glow').value).toBe('0.2');
  });
});

describe('Start/Toward grid', () => {
  const v = (x: Values = {}): Values => ({ ...TOWARD, ...x });
  const arrows = (p: { el: HTMLElement }) =>
    [...p.el.querySelectorAll('.grid svg g path')] as SVGPathElement[];
  it('keyboard: one tab stop, arrows move focus, the native click picks', () => {
    const e = ev();
    const p = createPanel(v(), e, 0);
    document.body.append(p.el);
    const bs = [...p.el.querySelectorAll<HTMLButtonElement>('.grid button')];
    expect(bs.filter((b) => b.tabIndex === 0)).toHaveLength(1);
    bs[0].focus();
    bs[0].dispatchEvent(
      new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }),
    );
    expect(document.activeElement).toBe(bs[1]);
    expect(bs.filter((b) => b.tabIndex === 0)).toEqual([bs[1]]);
    expect(e.change).not.toHaveBeenCalled();
    bs[1].dispatchEvent(
      new KeyboardEvent('keydown', { key: ' ', bubbles: true }),
    );
    expect(e.change).not.toHaveBeenCalled(); // Enter and Space: the button's own click
    bs[1].click();
    expect(e.change).toHaveBeenCalledWith('growFrom', [0.5, 0], true);
    p.el.remove();
  });
  it('click order in toward: Start, then Toward, then Start again', () => {
    const e = ev();
    const p = createPanel(v(), e, 0);
    const grid = p.el.querySelector('.grid') as HTMLElement;
    cell(p, 0, 1).click();
    expect(e.change).toHaveBeenLastCalledWith('growFrom', [0, 0.5], true);
    expect(grid.ariaLabel).toBe('Grow from and Grow to, next: Grow to');
    p.refresh(v({ growFrom: [0, 0.5] }));
    expect(grid.ariaLabel).toBe('Grow from and Grow to, next: Grow to');
    cell(p, 1, 0).click();
    expect(e.change).toHaveBeenLastCalledWith('growTo', [0.5, 0], true);
    expect(grid.ariaLabel).toBe('Grow from and Grow to, next: Grow from');
    p.refresh(v({ growFrom: [0, 0.5], growTo: [0.5, 0] }));
    cell(p, 2, 2).click();
    expect(e.change).toHaveBeenLastCalledWith('growFrom', [1, 1], true);
    p.refresh(v({ growFrom: [1, 1], growTo: [0.5, 0] }));
    e.change.mockClear();
    cell(p, 2, 2).click(); // Start's own cell as Toward
    expect(e.change).not.toHaveBeenCalled();
    cell(p, 0, 0).click();
    expect(e.change).toHaveBeenLastCalledWith('growFrom', [0, 0], true);
  });
  it('radial and inward clicks', () => {
    const e = ev();
    const p = createPanel({ seed: 1 }, e, 0);
    const grid = p.el.querySelector('.grid') as HTMLElement;
    expect(grid.ariaLabel).toBe('Grow from and Grow to, next: Grow from');
    cell(p, 0, 0).click();
    cell(p, 2, 2).click();
    expect(e.change.mock.calls.map((c) => c[0])).toEqual([
      'growFrom',
      'growFrom',
    ]);
    expect(grid.ariaLabel).toBe('Grow from and Grow to, next: Grow from');
    e.change.mockClear();
    p.refresh(v({ grows: 'inward' }));
    expect(grid.ariaLabel).toBe('Grow from and Grow to, next: Grow to');
    cell(p, 0, 0).click();
    cell(p, 2, 2).click();
    expect(e.change.mock.calls.map((c) => c[0])).toEqual(['growTo', 'growTo']);
    e.change.mockClear();
    p.refresh(v({ grows: 'inward', targets: 'random' }));
    expect(grid.ariaLabel).toBe('New random targets');
    cell(p, 0, 0).click();
    expect(e.newSeed).toHaveBeenCalledOnce();
    expect(e.change).not.toHaveBeenCalled();
  });
  it('arrow: one in toward, eight rays in radial inside the grid, none on one point', () => {
    const p = createPanel(v(), ev(), 0);
    expect(arrows(p)).toHaveLength(1);
    expect(arrows(p)[0].getAttribute('marker-end')).toMatch(/^url\(#/);
    p.refresh({ seed: 1 });
    expect(arrows(p)).toHaveLength(8);
    const box = (p.el.querySelector('.grid svg') as SVGSVGElement)
      .getAttribute('viewBox')
      ?.split(' ')
      .map(Number) as number[];
    for (const a of arrows(p))
      for (const [x, y] of (
        a.getAttribute('d')?.match(/-?[\d.]+ -?[\d.]+/g) ?? []
      ).map((m) => m.split(' ').map(Number))) {
        expect(x).toBeGreaterThanOrEqual(0);
        expect(x).toBeLessThanOrEqual(box[2]);
        expect(y).toBeGreaterThanOrEqual(0);
        expect(y).toBeLessThanOrEqual(box[3]);
      }
    p.refresh(v({ growTo: [0, 1] }));
    expect(arrows(p)).toHaveLength(0);
    p.refresh(v({ grows: 'inward', growTo: [0.5, 0.5] }));
    expect(arrows(p)).toHaveLength(6);
    p.refresh(v({ grows: 'inward', targets: 'random', tips: 3 }));
    expect(arrows(p)).toHaveLength(3);
    expect(p.el.querySelectorAll('.grid svg g circle')).toHaveLength(3);
  });
  it('Grows presets: inward heads for the centre with 12 tips; toward and radial leave it', () => {
    const e = ev();
    const p = createPanel(v({ spread: 0.6 }), e, 0);
    pick(p, 'input[name=grows][value=inward]');
    expect(e.change.mock.calls).toEqual([
      ['grows', 'inward', true],
      ['growTo', [0.5, 0.5], true],
      ['tips', 12, true],
      ['spread', 0.6, true],
    ]);
    for (const m of ['toward', 'radial']) {
      p.refresh(v({ grows: 'inward', targets: 'random', growTo: [0.5, 0.5] }));
      e.change.mockClear();
      pick(p, `input[name=grows][value=${m}]`);
      expect(e.change).toHaveBeenCalledWith('grows', undefined, true);
      expect(e.change).toHaveBeenCalledWith('targets', undefined, true);
    }
  });
  it('the target switch shows only in inward', () => {
    const e = ev();
    const p = createPanel(v(), e, 0);
    expect(shown(radio(p, 'input[name=targets]'))).toBe(false);
    p.refresh(v({ grows: 'inward' }));
    expect(shown(radio(p, 'input[name=targets]'))).toBe(true);
    expect(radio(p, 'input[name=grows][value=inward]').checked).toBe(true);
    expect(radio(p, 'input[name=targets][value=one]').checked).toBe(true);
    expect(
      radio(p, 'input[name=targets][value=random]').parentElement?.textContent,
    ).toBe('Random targets');
    pick(p, 'input[name=targets][value=random]');
    expect(e.change).toHaveBeenLastCalledWith('targets', 'random', true);
    pick(p, 'input[name=targets][value=one]');
    expect(e.change).toHaveBeenLastCalledWith('targets', undefined, true);
  });
  it('Expert in inward keeps the target switch', () => {
    const p = createPanel(v({ grows: 'inward' }), ev(), 2);
    expect(shown(radio(p, 'input[name=targets]'))).toBe(true);
  });
  it('inward with no Toward set points at the centre', () => {
    const p = createPanel({ seed: 1 }, ev(), 0);
    p.refresh({ seed: 1, grows: 'inward' });
    expect(cell(p, 1, 1).className).toBe('to');
    expect(cell(p, 1, 0).className).toBe('');
    p.setTier(2);
    const [x, y] = row(p, 'growTo').querySelectorAll<HTMLInputElement>(
      'input[type=range]',
    );
    expect([x.value, y.value]).toEqual(['0.5', '0.5']);
  });
  it('inward with spread 1 keeps Spread (inward is never radial)', () => {
    const p = createPanel({ seed: 1 }, ev(), 0);
    p.refresh({ seed: 1, grows: 'inward', spread: 1 });
    expect(shown(row(p, 'spread'))).toBe(true);
    expect(radio(p, 'input[name=grows][value=radial]').checked).toBe(false);
  });
  it('Expert has the grid and the x/y sliders; inward hides Start', () => {
    const p = createPanel(v(), ev(), 2);
    expect(shown(row(p, 'place'))).toBe(true);
    for (const k of ['growFrom', 'growTo']) {
      expect(shown(row(p, k))).toBe(true);
      expect(row(p, k).querySelectorAll('input[type=range]')).toHaveLength(2);
    }
    p.refresh(v({ grows: 'inward' }));
    expect(shown(row(p, 'growFrom'))).toBe(false);
    expect(shown(row(p, 'growTo'))).toBe(true);
  });
});
