import { describe, it, expect } from 'vitest';
import { greet } from './greet';

describe('greet', () => {
  it('greets Ada', () => {
    expect(greet('Ada')).toBe('Hello, Ada!');
  });

  it('greets Linus', () => {
    expect(greet('Linus')).toBe('Hello, Linus!');
  });
});
