import { describe, it, expect } from 'vitest';
import { formatDuration } from './formatDuration';

describe('formatDuration', () => {
  it('is defined', () => {
    expect(typeof formatDuration).toBe('function');
  });

  it('formats hours, minutes and seconds', () => {
    expect(formatDuration(3725)).toBe('1h 2m 5s');
  });

  it('formats zero as 0s', () => {
    expect(formatDuration(0)).toBe('0s');
  });

  it('formats sub-minute durations in seconds only', () => {
    expect(formatDuration(1)).toBe('1s');
    expect(formatDuration(59)).toBe('59s');
  });

  it('omits zero-valued units', () => {
    expect(formatDuration(60)).toBe('1m');
    expect(formatDuration(3600)).toBe('1h');
    expect(formatDuration(125)).toBe('2m 5s');
    expect(formatDuration(3605)).toBe('1h 5s');
  });

  it('truncates fractional seconds', () => {
    expect(formatDuration(1.9)).toBe('1s');
  });

  it('throws on negative or non-finite input', () => {
    expect(() => formatDuration(-1)).toThrow(RangeError);
    expect(() => formatDuration(Number.NaN)).toThrow(RangeError);
    expect(() => formatDuration(Number.POSITIVE_INFINITY)).toThrow(RangeError);
  });
});
