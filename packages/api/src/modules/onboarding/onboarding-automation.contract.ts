import { createHmac, timingSafeEqual } from 'node:crypto';

import type { OnboardingAutomationStep } from '@hrms/shared';
import { z } from 'zod';

// The wire contract between the HRMS and the onboarding workflow (n8n). Pure
// functions only, so the shape the workflow depends on is pinned by unit tests
// and documented in docs/onboarding-automation.md. Bump PAYLOAD_VERSION on any
// breaking change to the outgoing body.
export const PAYLOAD_VERSION = 2;
export const SIGNATURE_HEADER = 'x-hrms-signature';
export const DELIVERY_HEADER = 'x-hrms-delivery';
export const CALLBACK_PATH = '/automations/onboarding/callback';

export const STEP_LABELS: Readonly<Record<OnboardingAutomationStep, string>> = {
  offerLetter: 'Draft offer letter',
  offerEmail: 'Email offer and portal invite',
  contract: 'Draft contract and NDA',
  salaryLetter: 'Salary account letter',
};

export type OnboardingAutomationPayload = {
  readonly version: number;
  readonly event: 'onboarding.step.requested';
  readonly runId: string;
  readonly step: OnboardingAutomationStep;
  readonly stepLabel: string;
  readonly requestedAt: string;
  readonly requestedByUserId: string | null;
  readonly employer: { readonly organizationId: string; readonly name: string };
  readonly candidate: {
    readonly fullName: string;
    readonly firstName: string;
    readonly lastName: string;
    readonly personalEmail: string;
  };
  readonly offer: {
    readonly jobTitle: string;
    readonly currency: string;
    readonly annualSalary: number;
    readonly monthlySalary: number;
    readonly startDate: string;
    readonly probationDays: number | null;
    readonly noticePeriodDays: number | null;
    readonly acceptedAt: string | null;
  };
  // Only on the offerEmail step: the link the email carries. It opens the
  // pre-hire portal, where the candidate chooses a password.
  readonly portal: { readonly inviteUrl: string | null; readonly inviteExpiresAt: string | null };
  readonly documents: {
    readonly offerLetterUrl: string | null;
    readonly contractUrl: string | null;
    readonly ndaUrl: string | null;
    readonly salaryLetterUrl: string | null;
    readonly documentsFolderUrl: string | null;
  };
  readonly employee: { readonly id: string; readonly employeeNumber: string } | null;
  readonly callback: { readonly url: string | null; readonly method: 'POST' };
};

export type PayloadSource = {
  readonly runId: string;
  readonly step: OnboardingAutomationStep;
  readonly requestedAt: Date;
  readonly requestedByUserId: string | null;
  readonly employerOrganizationId: string;
  readonly onboarding: {
    readonly candidateName: string;
    readonly personalEmail: string;
    readonly jobTitle: string;
    readonly employerName: string;
    readonly annualSalary: string;
    readonly salaryCurrency: string;
    readonly startDate: string;
    readonly probationDays: number | null;
    readonly noticePeriodDays: number | null;
    readonly respondedAt: Date | null;
    readonly status: string;
    readonly offerLetterUrl: string | null;
    readonly contractUrl: string | null;
    readonly ndaUrl: string | null;
    readonly salaryLetterUrl: string | null;
    readonly documentsFolderUrl: string | null;
  };
  readonly employee: { readonly id: string; readonly employeeNumber: string } | null;
  readonly invite: { readonly url: string; readonly expiresAt: Date } | null;
  readonly publicApiUrl: string | null;
};

const roundMoney = (value: number): number => Math.round(value * 100) / 100;

export const splitName = (fullName: string): { firstName: string; lastName: string } => {
  const trimmed = fullName.trim().replace(/\s+/g, ' ');
  const lastSpace = trimmed.lastIndexOf(' ');
  return lastSpace === -1
    ? { firstName: trimmed, lastName: '' }
    : { firstName: trimmed.slice(0, lastSpace), lastName: trimmed.slice(lastSpace + 1) };
};

export const buildPayload = (source: PayloadSource): OnboardingAutomationPayload => {
  const { onboarding } = source;
  const annual = Number(onboarding.annualSalary);
  const annualSalary = Number.isFinite(annual) ? roundMoney(annual) : 0;
  return {
    version: PAYLOAD_VERSION,
    event: 'onboarding.step.requested',
    runId: source.runId,
    step: source.step,
    stepLabel: STEP_LABELS[source.step],
    requestedAt: source.requestedAt.toISOString(),
    requestedByUserId: source.requestedByUserId,
    employer: { organizationId: source.employerOrganizationId, name: onboarding.employerName },
    candidate: {
      fullName: onboarding.candidateName,
      ...splitName(onboarding.candidateName),
      personalEmail: onboarding.personalEmail,
    },
    offer: {
      jobTitle: onboarding.jobTitle,
      currency: onboarding.salaryCurrency,
      annualSalary,
      monthlySalary: roundMoney(annualSalary / 12),
      startDate: onboarding.startDate,
      probationDays: onboarding.probationDays,
      noticePeriodDays: onboarding.noticePeriodDays,
      acceptedAt:
        onboarding.respondedAt && onboarding.status !== 'declined'
          ? onboarding.respondedAt.toISOString()
          : null,
    },
    portal: {
      inviteUrl: source.invite?.url ?? null,
      inviteExpiresAt: source.invite?.expiresAt.toISOString() ?? null,
    },
    documents: {
      offerLetterUrl: onboarding.offerLetterUrl,
      contractUrl: onboarding.contractUrl,
      ndaUrl: onboarding.ndaUrl,
      salaryLetterUrl: onboarding.salaryLetterUrl,
      documentsFolderUrl: onboarding.documentsFolderUrl,
    },
    employee: source.employee,
    callback: {
      url: source.publicApiUrl ? `${source.publicApiUrl}${CALLBACK_PATH}` : null,
      method: 'POST',
    },
  };
};

// HMAC-SHA256 over the exact request body, hex encoded, GitHub-style prefix.
export const signBody = (secret: string, body: string): string =>
  `sha256=${createHmac('sha256', secret).update(body).digest('hex')}`;

// Constant-time check of an `Authorization: Bearer <secret>` header.
export const isAuthorizedBearer = (header: string | undefined, secret: string): boolean => {
  if (!header) return false;
  const match = /^Bearer\s+(.+)$/i.exec(header.trim());
  if (!match) return false;
  const given = Buffer.from(match[1].trim());
  const expected = Buffer.from(secret);
  return given.length === expected.length && timingSafeEqual(given, expected);
};

const optionalUrl = z
  .string()
  .trim()
  .url()
  .max(2000)
  .refine((value) => /^https?:\/\//i.test(value), 'Must be an http(s) URL');

// What the workflow POSTs back when a step finishes. Unknown fields are ignored
// so the workflow can send its whole item without trimming it first.
const callbackSchema = z.object({
  runId: z.string().uuid(),
  status: z.enum(['succeeded', 'failed']).default('succeeded'),
  message: z.string().max(2000).optional(),
  // The step's main document (offer letter, contract, salary letter).
  documentUrl: optionalUrl.optional(),
  // The contract step can return the NDA alongside the contract.
  ndaUrl: optionalUrl.optional(),
  documentsFolderUrl: optionalUrl.optional(),
});

export type OnboardingAutomationCallback = {
  readonly runId: string;
  readonly status: 'succeeded' | 'failed';
  readonly message: string | null;
  readonly documentUrl: string | null;
  readonly ndaUrl: string | null;
  readonly documentsFolderUrl: string | null;
};

export type ParsedCallback =
  | { readonly ok: true; readonly value: OnboardingAutomationCallback }
  | { readonly ok: false; readonly error: string };

export const parseCallback = (body: unknown): ParsedCallback => {
  const parsed = callbackSchema.safeParse(body);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    return { ok: false, error: `${issue.path.join('.') || 'body'}: ${issue.message}` };
  }
  return {
    ok: true,
    value: {
      runId: parsed.data.runId,
      status: parsed.data.status,
      message: parsed.data.message?.trim() || null,
      documentUrl: parsed.data.documentUrl ?? null,
      ndaUrl: parsed.data.ndaUrl ?? null,
      documentsFolderUrl: parsed.data.documentsFolderUrl ?? null,
    },
  };
};
