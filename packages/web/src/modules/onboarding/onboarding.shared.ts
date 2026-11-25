import { formatMoney, type OnboardingAutomationStep } from '@hrms/shared';

export type PreHireOnboarding = {
  readonly id: string;
  readonly status: 'invited' | 'accepted' | 'declined' | 'active' | 'deactivated';
  readonly candidateName: string;
  readonly employerName: string;
  readonly jobTitle: string;
  readonly annualSalary: number;
  readonly monthlySalary: number;
  readonly salaryCurrency: string;
  readonly startDate: string;
  readonly probationDays: number | null;
  readonly noticePeriodDays: number | null;
  readonly respondedAt: string | null;
  readonly hasEmployeeRecord: boolean;
  readonly formSubmittedAt: string | null;
  readonly contractSignedAt: string | null;
  readonly activatedAt: string | null;
  readonly offerLetterUrl: string | null;
  readonly contractUrl: string | null;
  readonly ndaUrl: string | null;
};

export const stepLabels: Record<OnboardingAutomationStep, string> = {
  offerLetter: 'Draft offer letter',
  offerEmail: 'Email offer & invite',
  contract: 'Draft contract & NDA',
  salaryLetter: 'Salary account letter',
};

export const monthlyPay = (onboarding: Pick<PreHireOnboarding, 'monthlySalary' | 'salaryCurrency'>): string =>
  formatMoney(onboarding.monthlySalary, onboarding.salaryCurrency);

export const daysLabel = (days: number | null): string =>
  days === null ? 'Not set' : `${days} day${days === 1 ? '' : 's'}`;

export const errorMessage = (cause: unknown, fallback: string): string =>
  cause instanceof Error && cause.message ? cause.message : fallback;

// The typed name is a signature: same words, any case or spacing.
export const sameName = (typed: string, expected: string): boolean =>
  typed.trim().replace(/\s+/g, ' ').toLowerCase() === expected.trim().replace(/\s+/g, ' ').toLowerCase();
