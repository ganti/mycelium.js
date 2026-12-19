import { describe, expect, it } from 'vitest';
import { loopText, parseLoop } from './model';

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
