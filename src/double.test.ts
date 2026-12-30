import { describe, it, expect } from 'vitest';
import { double } from './double';

describe('double', () => {
  it('double(2) === 4', () => {
    expect(double(2)).toBe(4);
  });

  it('double(-3) === -6', () => {
    expect(double(-3)).toBe(-6);
  });
});
