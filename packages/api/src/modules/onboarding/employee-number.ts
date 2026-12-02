// Employee IDs, as the Notion Employees sheet made them (its Alt-ID): TE-<client
// code>-<four digits>, counting up separately for each client. PwrTech is
// TE-PWR-0001, TE-PWR-0002 …, SynAck TE-SYN-0001 …, Tethr TE-TET-0001 … The ID
// is printed on the contract and the bank letter, so it is made once, when the
// hire's employee record exists, and never typed in by hand.
export const EMPLOYEE_ID_PREFIX = 'TE';
export const EMPLOYEE_ID_CODE_PATTERN = /^[A-Z0-9]{2,6}$/;
const MAX_NUMBER = 999_999;

// The record an offer acceptance creates before the real ID is made.
export const isPlaceholderEmployeeNumber = (employeeNumber: string): boolean =>
  /^EMP-/i.test(employeeNumber);

export const normalizeSeriesCode = (value: string): string => value.trim().toUpperCase();

export const seriesPrefix = (code: string): string => `${EMPLOYEE_ID_PREFIX}-${code}-`;

export const formatEmployeeNumber = (code: string, sequence: number): string =>
  `${seriesPrefix(code)}${String(sequence).padStart(4, '0')}`;

// One above the highest number already used in the series, but never below
// `startAt`. IDs outside the series (an old TTR-012, say) are ignored.
export const nextSequence = (
  existingNumbers: readonly string[],
  code: string,
  startAt: number,
): number => {
  const pattern = new RegExp(`^${seriesPrefix(code)}(\\d+)$`);
  let highest = 0;
  for (const employeeNumber of existingNumbers) {
    const match = pattern.exec(employeeNumber);
    if (match) highest = Math.max(highest, Number(match[1]));
  }
  const next = Math.max(highest + 1, startAt);
  if (next > MAX_NUMBER) throw new RangeError('The employee ID series is full');
  return next;
};
