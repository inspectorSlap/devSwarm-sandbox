import { describe, it, expect } from 'vitest';
import { average } from './average';

describe('average', () => {
  it('is defined', () => {
    expect(typeof average).toBe('function');
  });

  it('returns the arithmetic mean of a non-empty list', () => {
    expect(average([1, 2, 3, 4])).toBe(2.5);
  });

  it('handles a single element', () => {
    expect(average([7])).toBe(7);
  });

  it('handles negative numbers', () => {
    expect(average([-2, 2, -4, 4, 0])).toBe(0);
  });

  it('throws on an empty list with a clear message', () => {
    expect(() => average([])).toThrow(Error);
    expect(() => average([])).toThrow(/mean is undefined/);
  });
});
