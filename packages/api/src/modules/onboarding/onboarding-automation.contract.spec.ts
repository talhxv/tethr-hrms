import { createHmac } from 'node:crypto';

import type { OnboardingCase } from './entities/onboarding-case.entity';
import {
  buildPayload,
  isAuthorizedBearer,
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
  step: 'offerEmail',
  requestedAt: new Date('2026-11-25T10:00:00.000Z'),
  requestedByUserId: 'user-hr',
  employerOrganizationId: 'org-employer',
  onboarding: {
    candidateName: 'Alex  Morgan',
    personalEmail: 'alex@example.com',
    jobTitle: 'Product Engineer',
    employerName: 'Acme Robotics',
    annualSalary: '1800000.00',
    salaryCurrency: 'PKR',
    startDate: '2026-12-01',
    probationDays: 90,
    noticePeriodDays: 30,
    respondedAt: null,
    status: 'invited',
    offerLetterUrl: 'https://docs.google.com/document/d/offer',
    contractUrl: null,
    ndaUrl: null,
    salaryLetterUrl: null,
    documentsFolderUrl: null,
  },
  employee: null,
  invite: { url: 'https://app.example.com/invite/abc', expiresAt: new Date('2026-12-09T10:00:00.000Z') },
  publicApiUrl: 'https://api.example.com',
  ...overrides,
});

describe('onboarding automation contract', () => {
  it('builds the step payload the workflow reads', () => {
    const payload = buildPayload(source());
    expect(payload).toMatchObject({
      version: 2,
      event: 'onboarding.step.requested',
      runId: RUN_ID,
      step: 'offerEmail',
      stepLabel: 'Email offer and portal invite',
      employer: { organizationId: 'org-employer', name: 'Acme Robotics' },
      candidate: { fullName: 'Alex  Morgan', firstName: 'Alex', lastName: 'Morgan', personalEmail: 'alex@example.com' },
      offer: { currency: 'PKR', annualSalary: 1_800_000, monthlySalary: 150_000, startDate: '2026-12-01', acceptedAt: null },
      portal: { inviteUrl: 'https://app.example.com/invite/abc', inviteExpiresAt: '2026-12-09T10:00:00.000Z' },
      documents: { offerLetterUrl: 'https://docs.google.com/document/d/offer' },
      employee: null,
      callback: { url: 'https://api.example.com/automations/onboarding/callback', method: 'POST' },
    });
  });

  it('only carries an invite when there is one, and no callback without a public API address', () => {
    const payload = buildPayload(source({ step: 'contract', invite: null, publicApiUrl: null }));
    expect(payload.portal).toEqual({ inviteUrl: null, inviteExpiresAt: null });
    expect(payload.callback.url).toBeNull();
  });

  it('splits a full name into first and last', () => {
    expect(splitName('Alex Morgan')).toEqual({ firstName: 'Alex', lastName: 'Morgan' });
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

  it('reads a callback and ignores extra fields', () => {
    expect(
      parseCallback({ runId: RUN_ID, documentUrl: 'https://docs.google.com/document/d/c', ndaUrl: 'https://docs.google.com/document/d/n', extra: 1 }),
    ).toEqual({
      ok: true,
      value: {
        runId: RUN_ID,
        status: 'succeeded',
        message: null,
        documentUrl: 'https://docs.google.com/document/d/c',
        ndaUrl: 'https://docs.google.com/document/d/n',
        documentsFolderUrl: null,
      },
    });
    expect(parseCallback({ runId: 'nope' })).toMatchObject({ ok: false });
    expect(parseCallback({ runId: RUN_ID, documentUrl: 'javascript:alert(1)' })).toMatchObject({ ok: false });
  });

  it('files each step’s document in the right place', () => {
    const onboarding = { offerLetterUrl: null, contractUrl: null, ndaUrl: null, salaryLetterUrl: null, documentsFolderUrl: null } as OnboardingCase;
    applyDocuments(onboarding, 'contract', { documentUrl: 'https://x.test/c', ndaUrl: 'https://x.test/n', documentsFolderUrl: null });
    applyDocuments(onboarding, 'salaryLetter', { documentUrl: 'https://x.test/s', ndaUrl: null, documentsFolderUrl: 'https://x.test/f' });
    expect(onboarding).toMatchObject({
      contractUrl: 'https://x.test/c',
      ndaUrl: 'https://x.test/n',
      salaryLetterUrl: 'https://x.test/s',
      documentsFolderUrl: 'https://x.test/f',
      offerLetterUrl: null,
    });
  });
});
