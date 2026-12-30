import { createHmac } from 'node:crypto';

import { renderSlack } from '../../core/notifications/notification.templates';

import type { OnboardingCase } from './entities/onboarding-case.entity';
import {
  buildPayload,
  isAuthorizedBearer,
  letterDate,
  missingResult,
  parseCallback,
  signBody,
  splitName,
  STEP_LABELS,
  type PayloadSource,
} from './onboarding-automation.contract';
import {
  applyDocuments,
  holdsSeveralAddresses,
  stepBlocker,
} from './onboarding-automation.service';
import { monthlySalaries } from './pre-hire-onboarding.service';

const SECRET = 's'.repeat(40);
const RUN_ID = '8a6b7b0e-6f6b-4f1e-9a51-3f4f0c2d1e11';

const source = (overrides: Partial<PayloadSource> = {}): PayloadSource => ({
  runId: RUN_ID,
  step: 'offer',
  requestedAt: new Date('2026-11-25T10:00:00.000Z'),
  workflowClientId: 'workflow-client-acme',
  onboarding: {
    candidateName: 'Alex Morgan',
    personalEmail: 'alex@example.com',
    jobTitle: 'Product Engineer',
    employerName: 'Acme Robotics',
    salaryCurrency: 'PKR',
    monthlySalaryUsd: '540.00',
    monthlySalaryPkr: '150000.00',
    startDate: '2026-12-01',
    probationDays: 90,
    noticePeriodDays: 30,
    employmentBasis: 'fullTime',
    partTimeStartDate: null,
    partTimeEndDate: null,
    inviteExpiresAt: new Date('2026-11-27T10:00:00.000Z'),
    documentsFolderUrl: null,
  },
  employeeNumber: null,
  answers: null,
  portalInviteUrl: 'https://app.example.com/invite/abc',
  callbackUrl: 'https://api.example.com/automations/onboarding/callback',
  ...overrides,
});

const ANSWERS = {
  nationalId: '12345-1234567-1',
  addressLine1: 'House 1, Street 2',
  city: 'Lahore',
  country: 'Pakistan',
  phoneNumber: '+92 300 0000000',
  bankName: 'Some Bank',
  bankAccountNumber: '0000-1111',
  hasBankAlHabibAccount: 'No',
  bankBranchAddress: 'Main Boulevard, Lahore',
  bankBranchCode: '0042',
};

describe('onboarding automation contract', () => {
  it('sends the offer step its facts once, with the portal link for the offer email', () => {
    expect(buildPayload(source())).toEqual({
      version: 5,
      runId: RUN_ID,
      step: 'offer',
      requestedAt: '2026-11-25T10:00:00.000Z',
      callbackUrl: 'https://api.example.com/automations/onboarding/callback',
      employer: { name: 'Acme Robotics', clientId: 'workflow-client-acme' },
      candidate: {
        fullName: 'Alex Morgan',
        firstName: 'Alex',
        lastName: 'Morgan',
        personalEmail: 'alex@example.com',
      },
      offer: {
        jobTitle: 'Product Engineer',
        employmentType: 'Full-Time',
        currency: 'PKR',
        monthlySalaryUsd: 540,
        monthlySalaryPkr: 150_000,
        startDate: '2026-12-01',
        probationDays: 90,
        noticePeriodDays: 30,
        partTimeStartDate: null,
        partTimeEndDate: null,
        validTill: 'November 27, 2026',
      },
      documentsFolderUrl: null,
      portalInviteUrl: 'https://app.example.com/invite/abc',
    });
  });

  it('sends the contract step the employee ID and the form answers, and no portal link', () => {
    const payload = buildPayload(
      source({
        step: 'contract',
        employeeNumber: 'TE-PWR-0013',
        answers: ANSWERS,
        onboarding: {
          ...source().onboarding,
          salaryCurrency: 'USD',
          monthlySalaryUsd: '1000.00',
          monthlySalaryPkr: null,
          employmentBasis: 'partTime',
          partTimeStartDate: '2026-12-01',
          partTimeEndDate: '2027-02-28',
          documentsFolderUrl: 'https://drive.example.com/f/alex',
        },
      }),
    );
    expect(payload).toMatchObject({
      version: 5,
      step: 'contract',
      employeeNumber: 'TE-PWR-0013',
      documentsFolderUrl: 'https://drive.example.com/f/alex',
      offer: {
        employmentType: 'Part-Time',
        currency: 'USD',
        // One currency only: the workflow works out the PKR figure.
        monthlySalaryUsd: 1000,
        monthlySalaryPkr: null,
        partTimeStartDate: '2026-12-01',
        partTimeEndDate: '2027-02-28',
      },
      // Only what the letters print: no phone, bank name or account number.
      personal: {
        nationalId: '12345-1234567-1',
        address: 'House 1, Street 2, Lahore, Pakistan',
        city: 'Lahore',
        hasBankAlHabibAccount: 'No',
        bankBranchAddress: 'Main Boulevard, Lahore',
        bankBranchCode: '0042',
      },
    });
    expect(Object.keys(payload)).not.toContain('portalInviteUrl');
    expect(
      Object.keys('personal' in payload && payload.personal ? payload.personal : {}),
    ).toHaveLength(6);
  });

  it('no longer sends the Notion-shaped copy or the dropped fields', () => {
    for (const step of ['offer', 'contract'] as const) {
      const body = JSON.stringify(buildPayload(source({ step, answers: ANSWERS })));
      for (const gone of [
        '"data"',
        '"form"',
        'properties',
        'annualSalary',
        '"monthlySalary"',
        'ndaUrl',
        'employmentBasis',
        'validUntil',
        'requestedByUserId',
        'organizationId',
        'stepLabel',
        '"event"',
        'bankAccountNumber',
        'phone',
      ]) {
        expect(body).not.toContain(gone);
      }
    }
  });

  it('formats letter dates like the workflow did', () => {
    expect(letterDate('2026-12-15')).toBe('December 15, 2026');
  });

  it('splits a full name into first and last', () => {
    expect(splitName('Mary Ann  Lee')).toEqual({ firstName: 'Mary Ann', lastName: 'Lee' });
    expect(splitName('Cher')).toEqual({ firstName: 'Cher', lastName: '' });
  });

  it('signs the exact body and accepts only the exact bearer secret', () => {
    const body = JSON.stringify({ hello: 'world' });
    expect(signBody(SECRET, body)).toBe(
      `sha256=${createHmac('sha256', SECRET).update(body).digest('hex')}`,
    );
    expect(isAuthorizedBearer(`Bearer ${SECRET}`, SECRET)).toBe(true);
    expect(isAuthorizedBearer(`Bearer ${SECRET}x`, SECRET)).toBe(false);
    expect(isAuthorizedBearer(undefined, SECRET)).toBe(false);
  });

  it('reads a callback, accepting the workflow’s folderUrl and ignoring extra fields', () => {
    expect(
      parseCallback({
        runId: RUN_ID,
        documentUrl: 'https://docs.example.com/c',
        folderUrl: 'https://drive.example.com/f',
        extra: 1,
      }),
    ).toEqual({
      ok: true,
      value: {
        runId: RUN_ID,
        status: 'succeeded',
        message: null,
        documentUrl: 'https://docs.example.com/c',
        gmailDraftUrl: null,
        ndaUrl: null,
        salaryLetterUrl: null,
        documentsFolderUrl: 'https://drive.example.com/f',
        receivedFields: ['runId', 'documentUrl', 'folderUrl', 'extra'],
      },
    });
    expect(parseCallback({ runId: 'nope' })).toMatchObject({ ok: false });
    expect(parseCallback({ runId: RUN_ID, documentUrl: 'javascript:alert(1)' })).toMatchObject({
      ok: false,
    });
  });

  it('accepts Apps Script’s own answer forwarded with the runId', () => {
    expect(
      parseCallback({
        runId: RUN_ID,
        success: true,
        error: '',
        docUrl: 'https://docs.example.com/d',
        folderUrl: 'https://drive.example.com/f',
      }),
    ).toMatchObject({
      ok: true,
      value: {
        status: 'succeeded',
        documentUrl: 'https://docs.example.com/d',
        documentsFolderUrl: 'https://drive.example.com/f',
      },
    });
    expect(
      parseCallback({ runId: RUN_ID, success: false, error: 'Template not found', docUrl: '' }),
    ).toMatchObject({
      ok: true,
      value: { status: 'failed', message: 'Template not found', documentUrl: null },
    });
    expect(
      parseCallback({ runId: RUN_ID, status: 'failed', message: 'Salary missing' }),
    ).toMatchObject({
      ok: true,
      value: { status: 'failed', message: 'Salary missing' },
    });
  });

  it('works out both monthly salaries from the monthly offer', () => {
    expect(monthlySalaries('150000.00', 'PKR', '540.00')).toEqual({
      monthlySalaryUsd: '540.00',
      monthlySalaryPkr: '150000.00',
    });
    expect(monthlySalaries('1000', 'usd', '280000')).toEqual({
      monthlySalaryUsd: '1000.00',
      monthlySalaryPkr: '280000.00',
    });
    expect(monthlySalaries('1000.00', 'USD', null)).toEqual({
      monthlySalaryUsd: '1000.00',
      monthlySalaryPkr: null,
    });
    expect(monthlySalaries('1000.00', 'EUR', '1')).toEqual({
      monthlySalaryUsd: null,
      monthlySalaryPkr: null,
    });
  });

  it('refuses a webhook URL with a second address pasted onto it', () => {
    const one = 'https://n8n.example.com/webhook/8a6b7b0e-6f6b-4f1e-9a51-3f4f0c2d1e11';
    expect(holdsSeveralAddresses(one)).toBe(false);
    expect(holdsSeveralAddresses(`${one}${one}`)).toBe(true);
    expect(holdsSeveralAddresses(`${one} ${one}`)).toBe(true);
  });

  describe('stops a step the workflow could not finish', () => {
    const KEYS = { 'org-client': 'workflow-client', 'org-tethr': 'workflow-tethr' };
    const hire = (overrides: Partial<OnboardingCase> = {}) =>
      ({
        organizationId: 'org-client',
        hiringOrganizationId: 'org-tethr',
        employerName: 'Acme Robotics',
        employmentBasis: 'fullTime',
        partTimeStartDate: null,
        partTimeEndDate: null,
        monthlySalary: '1000.00',
        documentsFolderUrl: 'https://drive.example.com/f',
        ...overrides,
      }) as OnboardingCase;

    it('lets a complete hire through', () => {
      expect(stepBlocker(hire(), 'offer', KEYS)).toBeNull();
      expect(stepBlocker(hire(), 'contract', KEYS)).toBeNull();
    });

    it('needs the employer linked to a workflow client', () => {
      expect(stepBlocker(hire(), 'offer', {})).toMatch(/not linked to a workflow client/);
    });

    it('needs the monthly salary in the offer currency only', () => {
      expect(stepBlocker(hire({ monthlySalary: '0.00' }), 'offer', KEYS)).toMatch(
        /Add the monthly salary first/,
      );
      // No USD/PKR pair is asked for: the workflow works out the other figure.
      expect(
        stepBlocker(
          { ...hire(), monthlySalaryUsd: null, monthlySalaryPkr: null } as OnboardingCase,
          'contract',
          KEYS,
        ),
      ).toBeNull();
    });

    it('has no client-side intern contract', () => {
      expect(stepBlocker(hire({ employmentBasis: 'intern' }), 'offer', KEYS)).toBeNull();
      expect(stepBlocker(hire({ employmentBasis: 'intern' }), 'contract', KEYS)).toMatch(
        /no contract template for an intern/,
      );
      expect(
        stepBlocker(
          hire({
            employmentBasis: 'intern',
            organizationId: 'org-tethr' as OnboardingCase['organizationId'],
          }),
          'contract',
          KEYS,
        ),
      ).toBeNull();
    });

    it('needs part-time dates for a client-side part-time contract', () => {
      expect(stepBlocker(hire({ employmentBasis: 'partTime' }), 'contract', KEYS)).toMatch(
        /part-time start and end dates/,
      );
      expect(
        stepBlocker(
          hire({
            employmentBasis: 'partTime',
            partTimeStartDate: '2026-12-01',
            partTimeEndDate: '2027-02-28',
          }),
          'contract',
          KEYS,
        ),
      ).toBeNull();
    });

    it('needs the Drive folder for the contract step, which also files the salary letter', () => {
      expect(stepBlocker(hire({ documentsFolderUrl: null }), 'contract', KEYS)).toMatch(
        /Drive folder/,
      );
      expect(stepBlocker(hire({ documentsFolderUrl: null }), 'offer', KEYS)).toBeNull();
    });
  });

  it('files each step’s document in the right place', () => {
    const onboarding = {
      offerLetterUrl: null,
      offerDraftUrl: null,
      contractUrl: null,
      // A contract sent earlier: new documents have to be reviewed and sent again.
      contractSentAt: new Date(),
      ndaUrl: null,
      salaryLetterUrl: null,
      documentsFolderUrl: null,
    } as OnboardingCase;
    applyDocuments(onboarding, 'offer', {
      documentUrl: 'https://x.test/o',
      gmailDraftUrl: 'https://mail.google.com/mail/u/0/#drafts/draft-id',
      ndaUrl: null,
      salaryLetterUrl: null,
      documentsFolderUrl: null,
    });
    applyDocuments(onboarding, 'contract', {
      documentUrl: 'https://x.test/c',
      gmailDraftUrl: null,
      ndaUrl: 'https://x.test/n',
      salaryLetterUrl: 'https://x.test/s',
      documentsFolderUrl: 'https://x.test/f',
    });
    expect(onboarding).toEqual({
      offerLetterUrl: 'https://x.test/o',
      offerDraftUrl: 'https://mail.google.com/mail/u/0/#drafts/draft-id',
      contractUrl: 'https://x.test/c',
      contractSentAt: null,
      ndaUrl: 'https://x.test/n',
      salaryLetterUrl: 'https://x.test/s',
      documentsFolderUrl: 'https://x.test/f',
    });
  });
});

describe('the contract step makes both letters', () => {
  it('reads the contract and salary letter from one callback (an NDA link is still accepted)', () => {
    const parsed = parseCallback({
      runId: RUN_ID,
      success: true,
      docUrl: 'https://x.test/c',
      ndaUrl: 'https://x.test/n',
      salaryLetterUrl: 'https://x.test/s',
      folderUrl: 'https://x.test/f',
    });
    expect(parsed).toEqual({
      ok: true,
      value: {
        runId: RUN_ID,
        status: 'succeeded',
        message: null,
        documentUrl: 'https://x.test/c',
        gmailDraftUrl: null,
        ndaUrl: 'https://x.test/n',
        salaryLetterUrl: 'https://x.test/s',
        documentsFolderUrl: 'https://x.test/f',
        receivedFields: ['runId', 'success', 'docUrl', 'ndaUrl', 'salaryLetterUrl', 'folderUrl'],
      },
    });
  });

  it('takes the contract from contractUrl too', () => {
    expect(
      parseCallback({
        runId: RUN_ID,
        success: true,
        contractUrl: 'https://x.test/c',
        salaryLetterUrl: 'https://x.test/s',
      }),
    ).toMatchObject({
      ok: true,
      value: { documentUrl: 'https://x.test/c', salaryLetterUrl: 'https://x.test/s' },
    });
  });

  it('refuses a "worked" reply that carries no document, naming what arrived', () => {
    const empty = parseCallback({ runId: RUN_ID, success: true, contract: 'x', salary: 'y' });
    if (!empty.ok) throw new Error('should parse');
    expect(missingResult('contract', empty.value)).toBe(
      'The workflow said the contract step worked but sent no link. Expected the contract link in contractUrl (or docUrl). Received: runId, success, contract, salary.',
    );
    const salaryOnly = parseCallback({
      runId: RUN_ID,
      success: true,
      salaryLetterUrl: 'https://x.test/s',
    });
    if (!salaryOnly.ok) throw new Error('should parse');
    expect(missingResult('contract', salaryOnly.value)).toMatch(/sent no link/);
    const draftOnly = parseCallback({
      runId: RUN_ID,
      success: true,
      gmailDraftUrl: 'https://mail.google.com/mail/u/0/#drafts/d',
    });
    if (!draftOnly.ok) throw new Error('should parse');
    expect(missingResult('offer', draftOnly.value)).toBeNull();
    // A reported failure needs no document.
    const failed = parseCallback({ runId: RUN_ID, success: false, error: 'Template missing' });
    if (!failed.ok) throw new Error('should parse');
    expect(missingResult('contract', failed.value)).toBeNull();
  });

  it('returns the exact Gmail offer draft URL separately from the generated letter', () => {
    const parsed = parseCallback({
      runId: RUN_ID,
      success: true,
      docUrl: 'https://docs.google.com/document/d/offer-letter',
      gmailDraftUrl: 'https://mail.google.com/mail/u/0/#drafts/draft-id',
    });
    expect(parsed).toMatchObject({
      ok: true,
      value: {
        documentUrl: 'https://docs.google.com/document/d/offer-letter',
        gmailDraftUrl: 'https://mail.google.com/mail/u/0/#drafts/draft-id',
      },
    });
  });

  it('has just the offer and contract steps', () => {
    expect(STEP_LABELS).toEqual({
      offer: 'Offer letter with the portal link',
      contract: 'Contract and salary account letter',
    });
  });

  it('posts the contract and salary letter for review, never an NDA, and escapes what it was given', () => {
    const message = renderSlack('onboardingDocumentsReady', {
      candidateName: 'Alex <!channel> Morgan',
      jobTitle: 'Product Engineer',
      employerName: 'Acme & Co',
      contractUrl: 'https://drive.example.com/c?x=1&y=2',
      ndaUrl: 'https://drive.example.com/n',
      salaryLetterUrl: 'https://drive.example.com/s|evil>',
      documentsFolderUrl: 'https://drive.example.com/f',
      note: null,
    });
    expect(message).toContain('Alex &lt;!channel&gt; Morgan');
    expect(message).toContain('Acme &amp; Co');
    expect(message).toContain('<https://drive.example.com/c?x=1&amp;y=2|Contract>');
    expect(message).not.toContain('NDA');
    expect(message).not.toContain('drive.example.com/n');
    expect(message).toContain('<https://drive.example.com/s%7Cevil%3E|Salary account letter>');
    expect(message).toContain('Open their Drive folder');
    expect(message).toContain('HR manager');
    expect(message).not.toContain('<!channel>');
  });

  it('says so when no salary letter was needed', () => {
    const message = renderSlack('onboardingDocumentsReady', {
      candidateName: 'Alex Morgan',
      contractUrl: 'https://drive.example.com/c',
      note: 'Already has a Bank Al Habib account; no letter needed',
    });
    expect(message).toContain(
      'Salary account letter: not made (Already has a Bank Al Habib account; no letter needed)',
    );
  });
});
