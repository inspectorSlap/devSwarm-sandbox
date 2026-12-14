export function average(numbers: number[]): number {
  if (numbers.length === 0) {
    throw new Error('Cannot compute the mean of an empty list: the mean is undefined');
  }
  return numbers.reduce((sum, n) => sum + n, 0) / numbers.length;
}
