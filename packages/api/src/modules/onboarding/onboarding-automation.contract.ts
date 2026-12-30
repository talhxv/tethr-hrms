import { createHmac, timingSafeEqual } from 'node:crypto';

import type { EmploymentBasis, OnboardingAutomationStep } from '@hrms/shared';
import { z } from 'zod';

// The wire contract between the HRMS and the onboarding workflow (n8n). Pure
// functions only, so the shape the workflow depends on is pinned by unit tests
// and documented in docs/onboarding-automation.md. Bump PAYLOAD_VERSION on any
// breaking change to the outgoing body.
//
// Each fact is sent once, in plain fields, and only on the step that uses it:
// the offer step carries the portal link, the contract step the employee ID
// and the onboarding-form answers. (Version 4 also sent every fact a second
// time, shaped like the old Notion page and Google Sheet; version 5 drops
// that copy.)
export const PAYLOAD_VERSION = 5;
export const SIGNATURE_HEADER = 'x-hrms-signature';
export const DELIVERY_HEADER = 'x-hrms-delivery';
export const CALLBACK_PATH = '/automations/onboarding/callback';

export const STEP_LABELS: Readonly<Record<OnboardingAutomationStep, string>> = {
  offer: 'Offer letter with the portal link',
  contract: 'Contract and salary account letter',
};

// What the letters print and the workflow's employment-type switch matches.
export const EMPLOYMENT_TYPE_LABEL: Readonly<Record<EmploymentBasis, string>> = {
  fullTime: 'Full-Time',
  partTime: 'Part-Time',
  intern: 'Intern',
};

// The intake-form answers the letters need, by the HRMS form's field keys.
export type IntakeAnswers = {
  readonly nationalId?: string;
  readonly addressLine1?: string;
  readonly city?: string;
  readonly postalCode?: string;
  readonly country?: string;
  readonly phoneNumber?: string;
  readonly bankName?: string;
  readonly bankAccountNumber?: string;
  readonly hasBankAlHabibAccount?: string;
  readonly bankBranchAddress?: string;
  readonly bankBranchCode?: string;
};

export type PayloadSource = {
  readonly runId: string;
  readonly step: OnboardingAutomationStep;
  readonly requestedAt: Date;
  // What the workflow's client switch matches for this employer (set per
  // employer in Settings → Automations).
  readonly workflowClientId: string;
  readonly onboarding: {
    readonly candidateName: string;
    readonly personalEmail: string;
    readonly jobTitle: string;
    readonly employerName: string;
    // The offer's currency (the employer's: PKR for Tethr, USD for clients).
    // Its monthly figure is always set; the other currency's figure only when
    // HR stated one, otherwise the workflow works it out.
    readonly salaryCurrency: string;
    readonly monthlySalaryUsd: string | null;
    readonly monthlySalaryPkr: string | null;
    readonly startDate: string;
    readonly probationDays: number | null;
    readonly noticePeriodDays: number | null;
    readonly employmentBasis: EmploymentBasis;
    readonly partTimeStartDate: string | null;
    readonly partTimeEndDate: string | null;
    readonly inviteExpiresAt: Date;
    readonly documentsFolderUrl: string | null;
  };
  // Contract step: the hire's employee ID (TE-PWR-0013).
  readonly employeeNumber: string | null;
  // Contract step: the onboarding-form answers.
  readonly answers: IntakeAnswers | null;
  // Offer step: the candidate's portal link, null when they have no portal
  // login (their email already belongs to an employee).
  readonly portalInviteUrl: string | null;
  readonly callbackUrl: string | null;
};

const roundMoney = (value: number): number => Math.round(value * 100) / 100;

const moneyOrNull = (value: string | null): number | null => {
  if (value === null) return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? roundMoney(parsed) : null;
};

export const splitName = (fullName: string): { firstName: string; lastName: string } => {
  const trimmed = fullName.trim().replace(/\s+/g, ' ');
  const lastSpace = trimmed.lastIndexOf(' ');
  return lastSpace === -1
    ? { firstName: trimmed, lastName: '' }
    : { firstName: trimmed.slice(0, lastSpace), lastName: trimmed.slice(lastSpace + 1) };
};

// "December 15, 2026" — the format the letters print (Luxon's 'MMMM d, yyyy').
export const letterDate = (value: Date | string): string => {
  const date = typeof value === 'string' ? new Date(`${value}T00:00:00Z`) : value;
  return new Intl.DateTimeFormat('en-US', {
    month: 'long',
    day: 'numeric',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(date);
};

const joinAddress = (answers: IntakeAnswers): string | null => {
  const parts = [answers.addressLine1, answers.city, answers.postalCode, answers.country]
    .map((part) => part?.trim())
    .filter((part): part is string => Boolean(part));
  return parts.length > 0 ? parts.join(', ') : null;
};

const buildCommon = (source: PayloadSource) => {
  const { onboarding } = source;
  return {
    version: PAYLOAD_VERSION,
    runId: source.runId,
    step: source.step,
    requestedAt: source.requestedAt.toISOString(),
    callbackUrl: source.callbackUrl,
    employer: { name: onboarding.employerName, clientId: source.workflowClientId },
    candidate: {
      fullName: onboarding.candidateName,
      ...splitName(onboarding.candidateName),
      personalEmail: onboarding.personalEmail,
    },
    offer: {
      jobTitle: onboarding.jobTitle,
      employmentType: EMPLOYMENT_TYPE_LABEL[onboarding.employmentBasis],
      // Monthly. `currency` is the one the offer was made in (the employer's),
      // and its figure is always set. The other figure is null unless HR
      // stated it: the workflow works it out.
      currency: onboarding.salaryCurrency.toUpperCase(),
      monthlySalaryUsd: moneyOrNull(onboarding.monthlySalaryUsd),
      monthlySalaryPkr: moneyOrNull(onboarding.monthlySalaryPkr),
      startDate: onboarding.startDate,
      probationDays: onboarding.probationDays,
      noticePeriodDays: onboarding.noticePeriodDays,
      partTimeStartDate: onboarding.partTimeStartDate,
      partTimeEndDate: onboarding.partTimeEndDate,
      // What the letter prints for "valid till": when the offer and its
      // portal link run out.
      validTill: letterDate(onboarding.inviteExpiresAt),
    },
    // The hire's Drive folder: made on the offer step, saved into on the
    // contract step.
    documentsFolderUrl: onboarding.documentsFolderUrl,
  };
};

export const buildPayload = (source: PayloadSource) => {
  const common = buildCommon(source);
  if (source.step === 'offer') {
    // The offer email carries this link: it opens the candidate's portal,
    // where they set a password and accept the offer. Treat it like a
    // password: email it, never log it or post it in Slack.
    return { ...common, portalInviteUrl: source.portalInviteUrl };
  }
  const { answers } = source;
  return {
    ...common,
    employeeNumber: source.employeeNumber,
    // The onboarding-form answers the contract and bank letter print.
    personal: answers
      ? {
          nationalId: answers.nationalId ?? null,
          address: joinAddress(answers),
          city: answers.city ?? null,
          hasBankAlHabibAccount: answers.hasBankAlHabibAccount ?? null,
          bankBranchAddress: answers.bankBranchAddress ?? null,
          bankBranchCode: answers.bankBranchCode ?? null,
        }
      : null,
  };
};

export type OnboardingAutomationPayload = ReturnType<typeof buildPayload>;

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

// Empty strings and nulls count as "not sent": Apps Script answers
// docUrl: '' on a failure, and the workflow forwards whatever it got.
const blankToUndefined = (value: unknown): unknown =>
  value === '' || value === null ? undefined : value;
const looseUrl = z.preprocess(blankToUndefined, optionalUrl.optional());
const looseText = z.preprocess(blankToUndefined, z.string().max(2000).optional());

// What the workflow POSTs back when a step finishes. Unknown fields are ignored
// so the workflow can send its whole item without trimming it first.
const callbackSchema = z.object({
  runId: z.string().uuid(),
  status: z.preprocess(blankToUndefined, z.enum(['succeeded', 'failed']).optional()),
  message: looseText,
  // Apps Script's own answer ({ success, error, docUrl, folderUrl }) can be
  // forwarded as it is, with the runId added: success=false reports a failure
  // with `error` as the message.
  success: z.preprocess(blankToUndefined, z.boolean().optional()),
  error: looseText,
  // The step's main document: the offer letter, or the contract. `contractUrl`
  // is the clearer name for the contract.
  documentUrl: looseUrl,
  docUrl: looseUrl,
  contractUrl: looseUrl,
  // Gmail draft link returned by the offer branch. The generated document URL
  // remains in documentUrl/docUrl; these are distinct artifacts.
  gmailDraftUrl: looseUrl,
  // The contract step returns the salary letter alongside the contract
  // (documentUrl). The salary letter is absent when the person already banks
  // with Bank Al Habib and no letter is needed. There is no NDA today; ndaUrl
  // is still accepted (and stored, not shown) so a workflow that sends it is
  // not refused.
  ndaUrl: looseUrl,
  salaryLetterUrl: looseUrl,
  // The person's Drive folder (the workflow's `folderUrl`).
  documentsFolderUrl: looseUrl,
  folderUrl: looseUrl,
});

export type OnboardingAutomationCallback = {
  readonly runId: string;
  readonly status: 'succeeded' | 'failed';
  readonly message: string | null;
  readonly documentUrl: string | null;
  readonly gmailDraftUrl: string | null;
  readonly ndaUrl: string | null;
  readonly salaryLetterUrl: string | null;
  readonly documentsFolderUrl: string | null;
  // The top-level field names the workflow sent (names only, never values),
  // so a refusal can say what arrived.
  readonly receivedFields: readonly string[];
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
  const failed = parsed.data.success === false || parsed.data.status === 'failed';
  return {
    ok: true,
    value: {
      runId: parsed.data.runId,
      status: failed ? 'failed' : 'succeeded',
      message: parsed.data.message?.trim() || (failed ? parsed.data.error?.trim() : null) || null,
      documentUrl: parsed.data.contractUrl ?? parsed.data.documentUrl ?? parsed.data.docUrl ?? null,
      gmailDraftUrl: parsed.data.gmailDraftUrl ?? null,
      ndaUrl: parsed.data.ndaUrl ?? null,
      salaryLetterUrl: parsed.data.salaryLetterUrl ?? null,
      documentsFolderUrl: parsed.data.documentsFolderUrl ?? parsed.data.folderUrl ?? null,
      receivedFields: Object.keys(body as Record<string, unknown>).slice(0, 30),
    },
  };
};

// A step that says it worked must hand back what it made: the offer letter or
// its Gmail draft, or the contract. Null when the callback is usable.
export const missingResult = (
  step: OnboardingAutomationStep,
  callback: Pick<
    OnboardingAutomationCallback,
    'status' | 'documentUrl' | 'gmailDraftUrl' | 'receivedFields'
  >,
): string | null => {
  if (callback.status !== 'succeeded') return null;
  if (step === 'offer' && (callback.documentUrl || callback.gmailDraftUrl)) return null;
  if (step === 'contract' && callback.documentUrl) return null;
  const expected =
    step === 'offer'
      ? 'the offer letter in docUrl or the Gmail draft in gmailDraftUrl'
      : 'the contract link in contractUrl (or docUrl)';
  const received = callback.receivedFields.join(', ') || 'nothing';
  return `The workflow said the ${step} step worked but sent no link. Expected ${expected}. Received: ${received}.`;
};
