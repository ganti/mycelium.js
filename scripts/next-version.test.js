import { expect, test } from 'vitest';
import { nextVersion } from './next-version.js';

test('first publish uses package.json', () =>
  expect(nextVersion('1.0.0', '')).toBe('1.0.0'));
test('minor counts up', () =>
  expect(nextVersion('1.0.0', '1.7.0')).toBe('1.8.0'));
test('a raised major starts at .0.0', () =>
  expect(nextVersion('2.0.0', '1.7.0')).toBe('2.0.0'));
test('after a major, minor counts up again', () =>
  expect(nextVersion('2.0.0', '2.0.0')).toBe('2.1.0'));
