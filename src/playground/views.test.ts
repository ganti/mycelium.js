import { describe, expect, it } from 'vitest';
import { flyInto, viewFromHash, withView } from './views';

describe('views', () => {
  it('daw=1 opens the DAW only with music on', () => {
    expect(viewFromHash({ seed: 1, daw: '1', music: '1' })).toBe('daw');
    expect(viewFromHash({ seed: 1, daw: '1' })).toBe('mycelium');
    expect(viewFromHash({ seed: 1, music: '1' })).toBe('mycelium');
  });

  it('withView writes daw=1 into the link and takes it out again', () => {
    const v = { seed: 1, music: '1' };
    const d = withView(v, 'daw');
    expect(d.daw).toBe('1');
    expect(viewFromHash(d)).toBe('daw');
    expect('daw' in withView(d, 'mycelium')).toBe(false);
    expect('daw' in v).toBe(false);
  });

  it('flyInto scales the box evenly over the target and crops the rest', () => {
    // 1600×900 into 400×400: scale 400/900, the scaled box is 711 wide, 155.5 px a side cropped (350 before scaling)
    const f = flyInto(
      { left: 0, top: 0, width: 1600, height: 900 },
      { left: 1200, top: 10, width: 400, height: 400 },
    );
    const s = 400 / 900;
    expect(f.transform).toBe(
      `translate(${1200 - (1600 * s - 400) / 2}px, 10px) scale(${s})`,
    );
    expect(f.clipPath).toBe(`inset(0px ${350}px 0px ${350}px)`);
  });
});
