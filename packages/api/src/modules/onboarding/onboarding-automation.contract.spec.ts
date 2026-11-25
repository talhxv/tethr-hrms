import { createHmac } from 'node:crypto';

import type { OnboardingCase } from './entities/onboarding-case.entity';
import {
  buildPayload,
  isAuthorizedBearer,
  letterDate,
  parseCallback,
  signBody,
  splitName,
  type PayloadSource,
} from './onboarding-automation.contract';
import { applyDocuments } from './onboarding-automation.service';

const SECRET = 's'.repeat(40);
const RUN_ID = '8a6b7b0e-6f6b-4f1e-9a51-3f4f0c2d1e11';

const source = (overrides: Partial<PayloadSource> = {}): PayloadSource => ({
  runId: RUN_ID,
  step: 'offer',
  requestedAt: new Date('2026-11-25T10:00:00.000Z'),
  requestedByUserId: 'user-hr',
  employerOrganizationId: 'org-employer',
  onboarding: {
    candidateName: 'Alex Morgan',
    personalEmail: 'alex@example.com',
    jobTitle: 'Product Engineer',
    employerName: 'Acme Robotics',
    annualSalary: '1800000.00',
    salaryCurrency: 'PKR',
    startDate: '2026-12-01',
    probationDays: 90,
    noticePeriodDays: 30,
    employmentBasis: 'fullTime',
    partTimeStartDate: null,
    partTimeEndDate: null,
    inviteExpiresAt: new Date('2026-11-27T10:00:00.000Z'),
    respondedAt: null,
    status: 'invited',
    offerLetterUrl: null,
    contractUrl: null,
    ndaUrl: null,
    salaryLetterUrl: null,
    documentsFolderUrl: 'https://drive.example.com/f/alex',
  },
  employee: null,
  answers: null,
  invite: { url: 'https://app.example.com/invite/abc', expiresAt: new Date('2026-11-27T10:00:00.000Z') },
  publicApiUrl: 'https://api.example.com',
  ...overrides,
});

describe('onboarding automation contract', () => {
  it('builds the clean step payload', () => {
    const payload = buildPayload(source());
    expect(payload).toMatchObject({
      version: 3,
      event: 'onboarding.step.requested',
      runId: RUN_ID,
      step: 'offer',
      employer: { organizationId: 'org-employer', name: 'Acme Robotics' },
      candidate: { fullName: 'Alex Morgan', firstName: 'Alex', lastName: 'Morgan', personalEmail: 'alex@example.com' },
      offer: {
        employmentBasis: 'fullTime',
        employmentType: 'Full-Time',
        currency: 'PKR',
        annualSalary: 1_800_000,
        monthlySalary: 150_000,
        validTill: 'November 27, 2026',
      },
      portal: { inviteUrl: 'https://app.example.com/invite/abc' },
      personal: null,
      callback: { url: 'https://api.example.com/automations/onboarding/callback', method: 'POST' },
    });
  });

  it('also speaks the Notion page shape the existing workflow reads', () => {
    const { data } = buildPayload(
      source({
        step: 'contract',
        employee: { id: 'employee-1', employeeNumber: 'TTR-045' },
        onboarding: {
          ...source().onboarding,
          salaryCurrency: 'USD',
          annualSalary: '12000.00',
          employmentBasis: 'partTime',
          partTimeStartDate: '2026-12-01',
          partTimeEndDate: '2027-02-28',
        },
      }),
    );
    expect(data.id).toBe(RUN_ID);
    expect(data.properties).toMatchObject({
      Status: { select: { name: 'Contract Letter - Review' } },
      'Full Name': { title: [{ plain_text: 'Alex Morgan', text: { content: 'Alex Morgan' } }] },
      'Role / Title': { rich_text: [{ plain_text: 'Product Engineer' }] },
      'Personal Email': { email: 'alex@example.com' },
      'Salary (USD)': { number: 1000 },
      'Salary (PKR)': { number: null },
      'Employment Type': { select: { name: 'Part-Time' } },
      Client: { relation: [{ id: 'org-employer', name: 'Acme Robotics' }] },
      'Alt-ID': { rich_text: [{ text: { content: 'TTR-045' } }] },
      'Part Time Start Date': { date: { start: '2026-12-01' } },
      'Part Time End Date': { date: { start: '2027-02-28' } },
      'Docs Drive': { url: 'https://drive.example.com/f/alex' },
    });
  });

  it('carries the onboarding-form answers under the Google Sheet column names', () => {
    const payload = buildPayload(
      source({
        step: 'salaryLetter',
        employee: { id: 'employee-1', employeeNumber: 'TTR-045' },
        answers: {
          nationalId: '12345-1234567-1',
          addressLine1: 'House 1, Street 2',
          city: 'Lahore',
          country: 'Pakistan',
          hasBankAlHabibAccount: 'No',
          bankBranchAddress: 'Main Boulevard, Lahore',
          bankBranchCode: '0042',
        },
      }),
    );
    expect(payload.form).toEqual({
      'Employee ID': 'TTR-045',
      'CNIC (Format: XXXXX-XXXXXXX-X)': '12345-1234567-1',
      'Complete Home Address': 'House 1, Street 2, Lahore, Pakistan',
      City: 'Lahore',
      'Branch Address': 'Main Boulevard, Lahore',
      'Branch Code': '0042',
      'Do you have a Bank Al Habib account?': 'No',
    });
    expect(payload.personal).toMatchObject({ nationalId: '12345-1234567-1', hasBankAlHabibAccount: 'No' });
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
    expect(signBody(SECRET, body)).toBe(`sha256=${createHmac('sha256', SECRET).update(body).digest('hex')}`);
    expect(isAuthorizedBearer(`Bearer ${SECRET}`, SECRET)).toBe(true);
    expect(isAuthorizedBearer(`Bearer ${SECRET}x`, SECRET)).toBe(false);
    expect(isAuthorizedBearer(undefined, SECRET)).toBe(false);
  });

  it('reads a callback, accepting the workflow’s folderUrl and ignoring extra fields', () => {
    expect(
      parseCallback({ runId: RUN_ID, documentUrl: 'https://docs.example.com/c', folderUrl: 'https://drive.example.com/f', extra: 1 }),
    ).toEqual({
      ok: true,
      value: {
        runId: RUN_ID,
        status: 'succeeded',
        message: null,
        documentUrl: 'https://docs.example.com/c',
        ndaUrl: null,
        documentsFolderUrl: 'https://drive.example.com/f',
      },
    });
    expect(parseCallback({ runId: 'nope' })).toMatchObject({ ok: false });
    expect(parseCallback({ runId: RUN_ID, documentUrl: 'javascript:alert(1)' })).toMatchObject({ ok: false });
  });

  it('files each step’s document in the right place', () => {
    const onboarding = { offerLetterUrl: null, contractUrl: null, ndaUrl: null, salaryLetterUrl: null, documentsFolderUrl: null } as OnboardingCase;
    applyDocuments(onboarding, 'offer', { documentUrl: 'https://x.test/o', ndaUrl: null, documentsFolderUrl: null });
    applyDocuments(onboarding, 'contract', { documentUrl: 'https://x.test/c', ndaUrl: 'https://x.test/n', documentsFolderUrl: null });
    applyDocuments(onboarding, 'salaryLetter', { documentUrl: 'https://x.test/s', ndaUrl: null, documentsFolderUrl: 'https://x.test/f' });
    expect(onboarding).toEqual({
      offerLetterUrl: 'https://x.test/o',
      contractUrl: 'https://x.test/c',
      ndaUrl: 'https://x.test/n',
      salaryLetterUrl: 'https://x.test/s',
      documentsFolderUrl: 'https://x.test/f',
    });
  });
});
