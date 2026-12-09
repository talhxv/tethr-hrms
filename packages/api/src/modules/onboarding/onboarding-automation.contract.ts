import { createHmac, timingSafeEqual } from 'node:crypto';

import type { EmploymentBasis, OnboardingAutomationStep } from '@hrms/shared';
import { z } from 'zod';

// The wire contract between the HRMS and the onboarding workflow (n8n). Pure
// functions only, so the shape the workflow depends on is pinned by unit tests
// and documented in docs/onboarding-automation.md. Bump PAYLOAD_VERSION on any
// breaking change to the outgoing body.
//
// Besides its own clean fields, every payload carries two compatibility blocks
// so the existing workflow keeps working with few node changes:
//   - `data.properties` is shaped exactly like the Notion page the workflow
//     used to receive (n8n exposes it as `$json.body.data.properties…`), with
//     `Status` set to the "… - Review" value its Switch already routes on;
//   - `form` carries the answers under the same column names as the Google
//     Sheet ("Tethr Employee Record Form (Responses)") it used to look up.
export const PAYLOAD_VERSION = 4;
export const SIGNATURE_HEADER = 'x-hrms-signature';
export const DELIVERY_HEADER = 'x-hrms-delivery';
export const CALLBACK_PATH = '/automations/onboarding/callback';

export const STEP_LABELS: Readonly<Record<OnboardingAutomationStep, string>> = {
  offer: 'Offer letter and portal invite',
  contract: 'Contract and salary account letter',
};

// The Notion Status each step stood for — what the workflow's Switch matches.
export const NOTION_STATUS_FOR_STEP: Readonly<Record<OnboardingAutomationStep, string>> = {
  offer: 'Offer Letter - Review',
  contract: 'Contract Letter - Review',
};

export const NOTION_EMPLOYMENT_TYPE: Readonly<Record<EmploymentBasis, string>> = {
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
  readonly requestedByUserId: string | null;
  readonly employerOrganizationId: string;
  // What the workflow's "Switch - Client" nodes match for this employer (the
  // id they used to read from the Notion Clients relation).
  readonly workflowClientId: string;
  readonly onboarding: {
    readonly candidateName: string;
    readonly personalEmail: string;
    readonly jobTitle: string;
    readonly employerName: string;
    // Monthly, in salaryCurrency (offers are made per month).
    readonly monthlySalary: string;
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
    readonly respondedAt: Date | null;
    readonly status: string;
    readonly offerLetterUrl: string | null;
    readonly offerDraftUrl: string | null;
    readonly contractUrl: string | null;
    readonly ndaUrl: string | null;
    readonly salaryLetterUrl: string | null;
    readonly documentsFolderUrl: string | null;
  };
  readonly employee: { readonly id: string; readonly employeeNumber: string } | null;
  readonly answers: IntakeAnswers | null;
  readonly invite: { readonly url: string; readonly expiresAt: Date } | null;
  readonly publicApiUrl: string | null;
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

const notionText = (value: string | null): { plain_text: string; text: { content: string } }[] =>
  value ? [{ plain_text: value, text: { content: value } }] : [];

const joinAddress = (answers: IntakeAnswers | null): string | null => {
  if (!answers) return null;
  const parts = [answers.addressLine1, answers.city, answers.postalCode, answers.country]
    .map((part) => part?.trim())
    .filter((part): part is string => Boolean(part));
  return parts.length > 0 ? parts.join(', ') : null;
};

export const buildPayload = (source: PayloadSource) => {
  const { onboarding, answers } = source;
  const monthly = Number(onboarding.monthlySalary);
  const monthlySalary = Number.isFinite(monthly) ? roundMoney(monthly) : 0;
  // Still sent for workflows that read it; the offer itself is monthly.
  const annualSalary = roundMoney(monthlySalary * 12);
  const monthlySalaryUsd = moneyOrNull(onboarding.monthlySalaryUsd);
  const monthlySalaryPkr = moneyOrNull(onboarding.monthlySalaryPkr);
  const currency = onboarding.salaryCurrency.toUpperCase();
  const names = splitName(onboarding.candidateName);
  const employeeNumber = source.employee?.employeeNumber ?? null;
  const address = joinAddress(answers);
  const hasBankAlHabib = answers?.hasBankAlHabibAccount ?? null;

  return {
    version: PAYLOAD_VERSION,
    event: 'onboarding.step.requested' as const,
    runId: source.runId,
    step: source.step,
    stepLabel: STEP_LABELS[source.step],
    requestedAt: source.requestedAt.toISOString(),
    requestedByUserId: source.requestedByUserId,
    employer: { organizationId: source.employerOrganizationId, name: onboarding.employerName },
    candidate: {
      fullName: onboarding.candidateName,
      ...names,
      personalEmail: onboarding.personalEmail,
      phone: answers?.phoneNumber ?? null,
    },
    offer: {
      jobTitle: onboarding.jobTitle,
      employmentBasis: onboarding.employmentBasis,
      employmentType: NOTION_EMPLOYMENT_TYPE[onboarding.employmentBasis],
      partTimeStartDate: onboarding.partTimeStartDate,
      partTimeEndDate: onboarding.partTimeEndDate,
      currency,
      annualSalary,
      monthlySalary,
      monthlySalaryUsd,
      monthlySalaryPkr,
      startDate: onboarding.startDate,
      probationDays: onboarding.probationDays,
      noticePeriodDays: onboarding.noticePeriodDays,
      validUntil: onboarding.inviteExpiresAt.toISOString(),
      // What the letter prints for "valid till" (the workflow's validTILL).
      validTill: letterDate(onboarding.inviteExpiresAt),
      acceptedAt:
        onboarding.respondedAt && onboarding.status !== 'declined'
          ? onboarding.respondedAt.toISOString()
          : null,
    },
    employee: source.employee,
    // The onboarding-form answers the contract and bank letter need. Null until
    // the candidate has sent the form.
    personal: answers
      ? {
          nationalId: answers.nationalId ?? null,
          address,
          city: answers.city ?? null,
          bankName: answers.bankName ?? null,
          bankAccountNumber: answers.bankAccountNumber ?? null,
          hasBankAlHabibAccount: hasBankAlHabib,
          bankBranchAddress: answers.bankBranchAddress ?? null,
          bankBranchCode: answers.bankBranchCode ?? null,
        }
      : null,
    // Only on the offer step: the link the email carries. It opens the
    // pre-hire portal, where the candidate chooses a password. Treat it like
    // a password — email it, never log it.
    portal: {
      inviteUrl: source.invite?.url ?? null,
      inviteExpiresAt: source.invite?.expiresAt.toISOString() ?? null,
    },
    documents: {
      offerLetterUrl: onboarding.offerLetterUrl,
      offerDraftUrl: onboarding.offerDraftUrl,
      contractUrl: onboarding.contractUrl,
      ndaUrl: onboarding.ndaUrl,
      salaryLetterUrl: onboarding.salaryLetterUrl,
      documentsFolderUrl: onboarding.documentsFolderUrl,
    },
    callback: {
      url: source.publicApiUrl ? `${source.publicApiUrl}${CALLBACK_PATH}` : null,
      method: 'POST' as const,
    },

    // ---- Compatibility: the Notion page the workflow used to receive ----
    data: {
      id: source.runId,
      properties: {
        Status: { select: { name: NOTION_STATUS_FOR_STEP[source.step] } },
        'Full Name': { title: notionText(onboarding.candidateName) },
        'Role / Title': { rich_text: notionText(onboarding.jobTitle) },
        'Personal Email': { email: onboarding.personalEmail },
        // Monthly, both filled: the workflow's "If - Salary exists" checks
        // need both, and its salary sub-workflow reads both.
        'Salary (USD)': { number: monthlySalaryUsd },
        'Salary (PKR)': { number: monthlySalaryPkr },
        'Employment Type': { select: { name: NOTION_EMPLOYMENT_TYPE[onboarding.employmentBasis] } },
        // The workflow switches on this id. It is the client id set for the
        // employer in Settings → Automations, so the existing values match.
        Client: { relation: [{ id: source.workflowClientId, name: onboarding.employerName }] },
        'Alt-ID': { rich_text: notionText(employeeNumber) },
        'Part Time Start Date': {
          date: onboarding.partTimeStartDate ? { start: onboarding.partTimeStartDate } : null,
        },
        'Part Time End Date': {
          date: onboarding.partTimeEndDate ? { start: onboarding.partTimeEndDate } : null,
        },
        'Docs Drive': { url: onboarding.documentsFolderUrl },
      },
    },

    // ---- Compatibility: the Google Sheet row the workflow used to look up ----
    form: answers
      ? {
          'Employee ID': employeeNumber,
          'CNIC (Format: XXXXX-XXXXXXX-X)': answers.nationalId ?? null,
          'Complete Home Address': address,
          City: answers.city ?? null,
          'Branch Address': answers.bankBranchAddress ?? null,
          'Branch Code': answers.bankBranchCode ?? null,
          'Do you have a Bank Al Habib account?': hasBankAlHabib,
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
  // The step's main document (offer letter, contract, salary letter).
  documentUrl: looseUrl,
  docUrl: looseUrl,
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
      documentUrl: parsed.data.documentUrl ?? parsed.data.docUrl ?? null,
      gmailDraftUrl: parsed.data.gmailDraftUrl ?? null,
      ndaUrl: parsed.data.ndaUrl ?? null,
      salaryLetterUrl: parsed.data.salaryLetterUrl ?? null,
      documentsFolderUrl: parsed.data.documentsFolderUrl ?? parsed.data.folderUrl ?? null,
    },
  };
};
