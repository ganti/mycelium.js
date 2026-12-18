import { describe, expect, it } from 'vitest';
import { flyTransform, viewFromHash, withView } from './views';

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

  it('flyTransform puts the small box back where the big one was', () => {
    expect(
      flyTransform(
        { left: 0, top: 0, width: 1600, height: 900 },
        { left: 1200, top: 10, width: 400, height: 225 },
      ),
    ).toBe('translate(-1200px, -10px) scale(4, 4)');
  });
});
