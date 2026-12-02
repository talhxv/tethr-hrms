import {
  formatEmployeeNumber,
  isPlaceholderEmployeeNumber,
  nextSequence,
  normalizeSeriesCode,
} from './employee-number';

describe('employee numbers', () => {
  it('formats like the Notion sheet', () => {
    expect(formatEmployeeNumber('PWR', 13)).toBe('TE-PWR-0013');
    expect(formatEmployeeNumber('SYN', 6)).toBe('TE-SYN-0006');
    expect(formatEmployeeNumber('TET', 12345)).toBe('TE-TET-12345');
  });

  it('starts at the configured number when the series is empty', () => {
    expect(nextSequence([], 'PWR', 13)).toBe(13);
    expect(nextSequence(['TTR-040', 'EMP-001'], 'PWR', 13)).toBe(13);
  });

  it('carries on one above the highest in use, counting this series only', () => {
    expect(nextSequence(['TE-PWR-0013', 'TE-PWR-0014', 'TE-SYN-0099', 'TTR-500'], 'PWR', 13)).toBe(15);
    expect(nextSequence(['TE-PWR-0003'], 'PWR', 13)).toBe(13);
  });

  it('never treats a similar code as the same series', () => {
    expect(nextSequence(['TE-PWRX-0050'], 'PWR', 1)).toBe(1);
  });

  it('knows a placeholder from a real ID', () => {
    expect(isPlaceholderEmployeeNumber('EMP-123456')).toBe(true);
    expect(isPlaceholderEmployeeNumber('TE-PWR-0013')).toBe(false);
  });

  it('upper-cases and trims a code', () => {
    expect(normalizeSeriesCode(' pwr ')).toBe('PWR');
  });
});
