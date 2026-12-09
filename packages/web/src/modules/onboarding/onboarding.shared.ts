import { formatMoney, type EmploymentBasis, type OnboardingAutomationStep } from '@hrms/shared';

export type PreHireOnboarding = {
  readonly id: string;
  readonly status: 'offerDraft' | 'invited' | 'accepted' | 'declined' | 'active' | 'deactivated';
  readonly candidateName: string;
  readonly employerName: string;
  readonly jobTitle: string;
  readonly monthlySalary: number;
  readonly salaryCurrency: string;
  readonly startDate: string;
  readonly probationDays: number | null;
  readonly noticePeriodDays: number | null;
  readonly respondedAt: string | null;
  readonly hasEmployeeRecord: boolean;
  readonly formSubmittedAt: string | null;
  // When HR sent the contract; the portal shows it for signing only after.
  readonly contractSentAt: string | null;
  readonly contractSignedAt: string | null;
  readonly activatedAt: string | null;
  readonly offerValidUntil: string;
  readonly employmentBasis: EmploymentBasis;
  readonly partTimeStartDate: string | null;
  readonly partTimeEndDate: string | null;
  readonly offerLetterUrl: string | null;
  readonly contractUrl: string | null;
};

export const stepLabels: Record<OnboardingAutomationStep, string> = {
  offer: 'Draft offer letter',
  contract: 'Make contract and salary letter',
};

export const basisLabels: Record<EmploymentBasis, string> = {
  fullTime: 'Full-time',
  partTime: 'Part-time',
  intern: 'Internship',
};

// An unanswered offer past its "valid until".
export const offerExpired = (onboarding: Pick<PreHireOnboarding, 'status' | 'offerValidUntil'>): boolean =>
  onboarding.status === 'invited' && new Date(onboarding.offerValidUntil).getTime() <= Date.now();

export const monthlyPay = (onboarding: Pick<PreHireOnboarding, 'monthlySalary' | 'salaryCurrency'>): string =>
  formatMoney(onboarding.monthlySalary, onboarding.salaryCurrency);

export const daysLabel = (days: number | null): string =>
  days === null ? 'Not set' : `${days} day${days === 1 ? '' : 's'}`;

export const errorMessage = (cause: unknown, fallback: string): string =>
  cause instanceof Error && cause.message ? cause.message : fallback;

// The typed name is a signature: same words, any case or spacing.
export const sameName = (typed: string, expected: string): boolean =>
  typed.trim().replace(/\s+/g, ' ').toLowerCase() === expected.trim().replace(/\s+/g, ' ').toLowerCase();
