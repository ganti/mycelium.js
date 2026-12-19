import { describe, expect, it } from 'vitest';
import { loopText, parseLoop, snapLoop } from './model';

describe('loop link text', () => {
  it('round-trips with one decimal', () => {
    expect(loopText([12.44, 20.46])).toBe('12.4-20.5');
    expect(parseLoop('12.4-20.5')).toEqual([12.4, 20.5]);
  });
  it('rejects what is not a loop', () => {
    for (const s of [
      undefined,
      3,
      '',
      'abc',
      '5',
      '5-',
      '-5-9',
      '9-5',
      '5-5',
      '1-2-3',
    ])
      expect(parseLoop(s)).toBeNull();
  });
});

describe('snapLoop', () => {
  const beats = Float64Array.from({ length: 20 }, (_, i) => 1 + i * 0.5);
  it('moves both ends to the nearest beat', () => {
    expect(snapLoop([2.2, 4.8], beats)).toEqual([2, 5]);
  });
  it('keeps at least one beat', () => {
    expect(snapLoop([2.1, 2.3], beats)).toEqual([2, 2.5]);
  });
  it('never starts off the beat, even before the first one', () => {
    expect(snapLoop([0.1, 30], beats)).toEqual([1, 10.5]);
    expect(snapLoop([10.4, 12], beats)).toEqual([10, 10.5]);
  });
  it('leaves a track without beats as it is', () => {
    expect(snapLoop([2.2, 4.8], new Float64Array(0))).toEqual([2.2, 4.8]);
  });
});
