import { toId, type EmployeeId, type OrganizationId, type UserId } from '@hrms/shared';
import type { DataSource, EntityManager } from 'typeorm';

import { ValidationFailedError } from '../../common/errors';
import type { AuditService } from '../../core/audit/audit.service';
import type { AccountInviteTokenService } from '../../core/auth/account-invite-token.service';
import type { AuthService } from '../../core/auth/auth.service';
import type { User } from '../../core/auth/user.entity';
import type { AuthorizationService } from '../../core/authz/authz.service';
import type { DomainEventPublisher } from '../../core/events/domain-event-publisher.service';
import type { NotificationService } from '../../core/notifications/notification.service';
import type { PlatformScopeService } from '../../core/tenancy/platform-scope.service';
import type { TenantContextService } from '../../core/tenancy/tenant-context.service';
import type { TenantScopedRepository } from '../../core/tenancy/tenant-scoped.repository';
import type { EmployeeDirectoryService, EmployeeService } from '../employee';
import type { FormsService } from '../forms/forms.service';
import type { OrganizationService } from '../organization/organization.service';
import type { OfferService } from '../recruitment/offer.service';

import { toCaseView, toPreHireView } from './dto/onboarding.outputs';
import type { OnboardingCase } from './entities/onboarding-case.entity';
import type { OnboardingAutomationService } from './onboarding-automation.service';
import type { PreHireInviteService } from './pre-hire-invite.service';
import { PreHireOnboardingService } from './pre-hire-onboarding.service';

const EMPLOYER = toId<OrganizationId>('org-employer');
const TETHR = toId<OrganizationId>('org-tethr');
const CANDIDATE = toId<UserId>('user-candidate');
const HR = toId<UserId>('user-hr');

const baseCase = (overrides: Partial<OnboardingCase> = {}): OnboardingCase =>
  ({
    id: 'case-1',
    organizationId: EMPLOYER,
    offerId: 'offer-1',
    applicationId: 'application-1',
    hiringOrganizationId: TETHR,
    issuedByUserId: HR,
    userId: CANDIDATE,
    employeeId: null,
    candidateName: 'Alex Morgan',
    personalEmail: 'alex@example.com',
    jobTitle: 'Product Engineer',
    employerName: 'Acme Robotics',
    monthlySalary: '150000.00',
    salaryCurrency: 'PKR',
    startDate: '2026-12-01',
    probationDays: 90,
    noticePeriodDays: 30,
    status: 'invited',
    inviteNonce: 'nonce-1',
    inviteExpiresAt: new Date(Date.now() + 86_400_000),
    firstSignedInAt: new Date(),
    respondedAt: null,
    responseName: null,
    formSubmittedAt: null,
    formSubmissionId: null,
    formLinkSlug: null,
    formLinkExpiresAt: null,
    contractSentAt: null,
    contractSignedAt: null,
    contractSignedName: null,
    activatedAt: null,
    deactivatedAt: null,
    deactivationReason: null,
    offerLetterUrl: null,
    contractUrl: null,
    ndaUrl: null,
    salaryLetterUrl: null,
    documentsFolderUrl: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  }) as OnboardingCase;

const build = (current: OnboardingCase | null, existingUser: Partial<User> | null = null) => {
  const published: unknown[] = [];
  const cases = {
    findOne: jest.fn().mockResolvedValue(current),
    create: jest.fn((value: Partial<OnboardingCase>) => ({ ...baseCase(), ...value })),
    save: jest.fn((value: OnboardingCase) => Promise.resolve(value)),
  } as unknown as TenantScopedRepository<OnboardingCase>;
  const manager = {
    save: jest.fn((value: unknown) => Promise.resolve(value)),
  } as unknown as EntityManager;
  const dataSource = {
    transaction: jest.fn((work: (target: EntityManager) => Promise<unknown>) => work(manager)),
  } as unknown as DataSource;
  const publisher = {
    publishWithin: jest.fn((_manager: unknown, input: unknown) => {
      published.push(input);
      return Promise.resolve();
    }),
  } as unknown as DomainEventPublisher;
  const audit = { record: jest.fn().mockResolvedValue(undefined) } as unknown as AuditService;
  const tenantContext = {
    getUserId: () => CANDIDATE,
    getOrganizationId: () => EMPLOYER,
    run: <T>(_context: unknown, work: () => T): T => work(),
  } as unknown as TenantContextService;
  const platformScope = {
    assertOperator: jest.fn().mockResolvedValue({}),
    switchTo: jest.fn((_input: unknown, work: () => Promise<unknown>) => work()),
  } as unknown as PlatformScopeService;
  const disableUser = jest.fn().mockResolvedValue({});
  const auth = {
    disableUser,
    reopenUser: jest.fn((id: string) =>
      Promise.resolve({ id, email: 'alex@example.com', status: 'invited' }),
    ),
    findUserByEmail: jest.fn().mockResolvedValue(existingUser),
    createUser: jest
      .fn()
      .mockResolvedValue({ id: CANDIDATE, email: 'alex@example.com', status: 'invited' }),
    getUserById: jest
      .fn()
      .mockResolvedValue({ id: CANDIDATE, email: 'alex@example.com', status: 'active' }),
    setInitialPassword: jest
      .fn()
      .mockResolvedValue({ id: CANDIDATE, email: 'alex@example.com', status: 'active' }),
    issueToken: jest.fn().mockReturnValue('session-token'),
  } as unknown as AuthService;
  const replaceSystemRole = jest.fn().mockResolvedValue(undefined);
  const assignSystemRole = jest.fn().mockResolvedValue(undefined);
  const holdsOnlySystemRole = jest.fn().mockResolvedValue(true);
  const authorization = {
    replaceSystemRole,
    assignSystemRole,
    holdsOnlySystemRole,
  } as unknown as AuthorizationService;
  const inviteTokens = {
    verify: jest
      .fn()
      .mockReturnValue({ userId: CANDIDATE, organizationId: EMPLOYER, nonce: 'nonce-1' }),
    newNonce: jest.fn().mockReturnValue('new-nonce'),
    newExpiry: jest.fn().mockReturnValue(new Date(Date.now() + 86_400_000)),
  } as unknown as AccountInviteTokenService;
  const offers = {
    getOfferRecord: jest.fn().mockResolvedValue({ posting: { sourceOrganizationId: EMPLOYER } }),
    send: jest.fn().mockResolvedValue({ offer: { status: 'sent' } }),
    portalEmailConflict: jest.fn().mockResolvedValue(null),
  } as unknown as OfferService;
  const organizations = {
    getById: jest
      .fn()
      .mockResolvedValue({ displayName: 'Acme Robotics', legalName: 'Acme Robotics' }),
  } as unknown as OrganizationService;
  const automation = {
    isReadyFor: jest.fn().mockResolvedValue(true),
    workflowBlocker: jest.fn().mockResolvedValue(null),
    requestRun: jest.fn().mockResolvedValue({ id: 'run-1' }),
    recordBlockedRun: jest.fn().mockResolvedValue({ id: 'run-blocked' }),
  } as unknown as OnboardingAutomationService;
  const forms = {
    getSubmissionForProjection: jest.fn().mockResolvedValue({
      submission: {
        id: 'submission-1',
        submittedAt: new Date('2026-12-09T10:00:00.000Z'),
        metadata: { refId: 'employee-1' },
        answers: {},
      },
    }),
  };
  const service = new PreHireOnboardingService(
    cases,
    dataSource,
    publisher,
    audit,
    tenantContext,
    platformScope,
    auth,
    authorization,
    inviteTokens,
    offers,
    organizations,
    forms as unknown as FormsService,
    {} as EmployeeService,
    {
      getById: jest.fn().mockResolvedValue({ employeeNumber: 'TTR-045' }),
    } as unknown as EmployeeDirectoryService,
    {
      newNonce: jest.fn().mockReturnValue('new-nonce'),
      newExpiry: jest.fn().mockReturnValue(new Date(Date.now() + 86_400_000)),
    } as unknown as PreHireInviteService,
    automation,
    { emailDelivers: false } as unknown as NotificationService,
  );
  return {
    service,
    published,
    disableUser,
    replaceSystemRole,
    assignSystemRole,
    holdsOnlySystemRole,
    cases,
    offers,
    auth,
    automation,
  };
};

describe('PreHireOnboardingService', () => {
  it('records the offer step as blocked, with the reason, when the email already has an employee login', async () => {
    const existingEmployeeLogin = {
      id: 'existing-employee-user',
      email: 'alex@example.com',
      employeeId: toId<EmployeeId>('employee-existing'),
      status: 'active',
    } as const;
    const { service, cases, offers, auth, assignSystemRole, automation } = build(
      null,
      existingEmployeeLogin,
    );
    (offers.getOfferRecord as jest.Mock).mockResolvedValue({
      candidate: { id: 'candidate-1', fullName: 'Alex Morgan', email: 'alex@example.com' },
      posting: { title: 'Product Engineer', sourceOrganizationId: EMPLOYER },
      offer: {
        id: 'offer-1',
        applicationId: 'application-1',
        baseSalary: '150000.00',
        salaryCurrency: 'PKR',
        equivalentMonthlySalary: '540.00',
        startDate: '2026-12-01',
        probationDays: 90,
        noticePeriodDays: 30,
        employmentBasis: 'fullTime',
        partTimeStartDate: null,
        partTimeEndDate: null,
      },
    });

    const reason =
      'This email already signs in to Acme Robotics as employee TE-ACM-0002, so the offer can’t get a portal link. Use a different email for this candidate.';
    (offers.portalEmailConflict as jest.Mock).mockResolvedValue(reason);

    const created = await service.openFromOffer('offer-1', HR);

    expect(created).toMatchObject({ status: 'offerDraft', userId: null, offerId: 'offer-1' });
    expect(cases.save).toHaveBeenCalledWith(expect.objectContaining({ userId: null }));
    expect(auth.createUser).not.toHaveBeenCalled();
    expect(assignSystemRole).not.toHaveBeenCalled();
    // A draft without the portal link is never asked for; HR sees why.
    expect(offers.portalEmailConflict).toHaveBeenCalledWith('alex@example.com', EMPLOYER);
    expect(automation.requestRun).not.toHaveBeenCalled();
    expect(automation.recordBlockedRun).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'case-1' }),
      'offer',
      HR,
      reason,
    );
  });

  it('makes the portal login with the offer draft, so the draft can carry the link', async () => {
    const { service, offers, auth, assignSystemRole, automation } = build(null);
    (offers.getOfferRecord as jest.Mock).mockResolvedValue({
      candidate: { id: 'candidate-1', fullName: 'Alex Morgan', email: 'alex@example.com' },
      posting: { title: 'Product Engineer', sourceOrganizationId: EMPLOYER },
      offer: {
        id: 'offer-1',
        applicationId: 'application-1',
        baseSalary: '150000.00',
        salaryCurrency: 'PKR',
        equivalentMonthlySalary: '540.00',
        startDate: '2026-12-01',
        probationDays: 90,
        noticePeriodDays: 30,
        employmentBasis: 'fullTime',
        partTimeStartDate: null,
        partTimeEndDate: null,
      },
    });

    const created = await service.openFromOffer('offer-1', HR);

    expect(created).toMatchObject({ status: 'offerDraft', userId: CANDIDATE });
    expect(auth.createUser).toHaveBeenCalledWith(
      expect.objectContaining({ email: 'alex@example.com', status: 'invited' }),
    );
    expect(assignSystemRole).toHaveBeenCalledWith(CANDIDATE, 'preHire');
    // The offer step goes out with the login in place.
    expect(automation.requestRun).toHaveBeenCalledWith(
      expect.objectContaining({ userId: CANDIDATE, status: 'offerDraft' }),
      'offer',
      HR,
    );
  });

  it('opens the offer for an answer when HR marks it sent', async () => {
    const { service, auth } = build(baseCase({ status: 'offerDraft', firstSignedInAt: null }));

    const sent = await service.markOfferSent('offer-1');

    expect(sent).toMatchObject({ status: 'invited', userId: CANDIDATE });
    expect(auth.createUser).not.toHaveBeenCalled();
  });

  it('gives a draft opened before this change its portal login when HR marks it sent', async () => {
    const current = baseCase({ status: 'offerDraft', userId: null });
    const { service, cases, auth, assignSystemRole } = build(current);

    const activated = await service.markOfferSent('offer-1');

    expect(activated).toMatchObject({ status: 'invited', userId: CANDIDATE });
    expect(auth.createUser).toHaveBeenCalledWith(
      expect.objectContaining({ email: 'alex@example.com', status: 'invited' }),
    );
    expect(assignSystemRole).toHaveBeenCalledWith(CANDIDATE, 'preHire');
    expect(cases.save).toHaveBeenCalledWith(expect.objectContaining({ status: 'invited' }));
  });

  it('counts the offer as sent when the candidate opens its link before HR marks it', async () => {
    const { service, offers, auth } = build(
      baseCase({ status: 'offerDraft', firstSignedInAt: null }),
    );

    const session = await service.acceptInvite('token', 'a-long-password-1');

    expect(offers.send).toHaveBeenCalledWith('offer-1');
    expect(auth.setInitialPassword).toHaveBeenCalledWith(CANDIDATE, 'a-long-password-1');
    expect(session.token).toBe('session-token');
    const answered = await service.respond(true, 'Alex Morgan');
    expect(answered.status).toBe('accepted');
  });

  it('turns the candidate away when the offer was withdrawn before they opened it', async () => {
    const { service, offers, auth } = build(
      baseCase({ status: 'offerDraft', firstSignedInAt: null }),
    );
    (offers.send as jest.Mock).mockRejectedValue(new Error('Only a draft offer can be sent'));
    (offers.getOfferRecord as jest.Mock).mockResolvedValue({ offer: { status: 'withdrawn' } });

    await expect(service.acceptInvite('token', 'a-long-password-1')).rejects.toThrow(
      'no longer available',
    );
    expect(auth.setInitialPassword).not.toHaveBeenCalled();
  });

  it('closes the case and the login when the offer is withdrawn', async () => {
    const draft = build(baseCase({ status: 'offerDraft' }));
    await draft.service.closeForWithdrawnOffer('offer-1');
    expect(draft.cases.save).toHaveBeenCalledWith(
      expect.objectContaining({
        status: 'deactivated',
        deactivationReason: 'The offer was withdrawn',
      }),
    );
    expect(draft.disableUser).toHaveBeenCalledWith(CANDIDATE);

    const hired = build(baseCase({ status: 'accepted' }));
    await hired.service.closeForWithdrawnOffer('offer-1');
    expect(hired.cases.save).not.toHaveBeenCalled();
    expect(hired.disableUser).not.toHaveBeenCalled();
  });

  it('only closes the case of a hire kept as an inactive employee when their candidate is deleted', async () => {
    const signed = build(baseCase({ status: 'active' }));
    // A removal would open a transaction on a manager that cannot delete, and throw.
    await signed.service.removeForDeletedCandidate([
      {
        offerId: 'offer-1',
        employerOrganizationId: EMPLOYER,
        hiredEmployeeId: 'employee-1' as never,
        employeeKept: true,
      },
    ]);
    expect(signed.cases.save).toHaveBeenCalledWith(
      expect.objectContaining({ status: 'deactivated' }),
    );
    expect(signed.disableUser).toHaveBeenCalledWith(CANDIDATE);

    const closed = build(baseCase({ status: 'deactivated' }));
    await closed.service.removeForDeletedCandidate([
      { offerId: 'offer-1', employerOrganizationId: EMPLOYER, hiredEmployeeId: null, employeeKept: true },
    ]);
    expect(closed.cases.save).not.toHaveBeenCalled();
  });

  it('refuses to redraft an offer whose email still has no portal login, saying why', async () => {
    const existingEmployeeLogin = {
      id: 'existing-employee-user',
      email: 'alex@example.com',
      employeeId: toId<EmployeeId>('employee-existing'),
      status: 'disabled',
    } as const;
    const { service, offers, automation } = build(
      baseCase({ status: 'offerDraft', userId: null, firstSignedInAt: null }),
      existingEmployeeLogin,
    );
    (offers.portalEmailConflict as jest.Mock).mockResolvedValue(
      'This email belongs to former employee TE-ACM-0002 at Acme Robotics, whose login is switched off, so the offer can’t get a portal link. Use a different email for this candidate.',
    );

    await expect(service.runStep('offer-1', 'offer')).rejects.toThrow(
      'This email belongs to former employee TE-ACM-0002',
    );
    expect(automation.requestRun).not.toHaveBeenCalled();
  });

  it('gives a draft its portal login on retry once the email is free', async () => {
    const { service, auth, assignSystemRole, automation } = build(
      baseCase({ status: 'offerDraft', userId: null, firstSignedInAt: null }),
    );

    await service.runStep('offer-1', 'offer');

    expect(auth.createUser).toHaveBeenCalledWith(
      expect.objectContaining({ email: 'alex@example.com', status: 'invited' }),
    );
    expect(assignSystemRole).toHaveBeenCalledWith(CANDIDATE, 'preHire');
    expect(automation.requestRun).toHaveBeenCalledWith(
      expect.objectContaining({ userId: CANDIDATE }),
      'offer',
      CANDIDATE,
    );
  });

  it('switches a portal login from an earlier, withdrawn offer back on for the new offer', async () => {
    const switchedOff = { id: 'user-earlier', email: 'alex@example.com', employeeId: null, status: 'disabled' } as const;
    const { service, offers, auth, assignSystemRole, holdsOnlySystemRole, automation } = build(
      null,
      switchedOff,
    );
    (offers.getOfferRecord as jest.Mock).mockResolvedValue({
      candidate: { id: 'candidate-1', fullName: 'Alex Morgan', email: 'alex@example.com' },
      posting: { title: 'Product Engineer', sourceOrganizationId: EMPLOYER },
      offer: {
        id: 'offer-1',
        applicationId: 'application-1',
        baseSalary: '150000.00',
        salaryCurrency: 'PKR',
        equivalentMonthlySalary: null,
        startDate: '2026-12-01',
        probationDays: 90,
        noticePeriodDays: 30,
        employmentBasis: 'fullTime',
        partTimeStartDate: null,
        partTimeEndDate: null,
      },
    });

    const created = await service.openFromOffer('offer-1', HR);

    expect(holdsOnlySystemRole).toHaveBeenCalledWith('user-earlier', 'preHire');
    expect(auth.reopenUser).toHaveBeenCalledWith('user-earlier');
    expect(auth.createUser).not.toHaveBeenCalled();
    expect(assignSystemRole).toHaveBeenCalledWith('user-earlier', 'preHire');
    expect(created).toMatchObject({ userId: 'user-earlier' });
    expect(automation.requestRun).toHaveBeenCalledWith(
      expect.objectContaining({ userId: 'user-earlier' }),
      'offer',
      HR,
    );
  });

  it('leaves a switched-off staff login off and blocks the offer step instead', async () => {
    const staff = { id: 'user-staff', email: 'alex@example.com', employeeId: null, status: 'disabled' } as const;
    const { service, auth, holdsOnlySystemRole, automation } = build(
      baseCase({ status: 'offerDraft', userId: null, firstSignedInAt: null }),
      staff,
    );
    holdsOnlySystemRole.mockResolvedValue(false);

    await expect(service.runStep('offer-1', 'offer')).rejects.toThrow(
      'No portal login could be made for this email',
    );
    expect(auth.reopenUser).not.toHaveBeenCalled();
    expect(automation.requestRun).not.toHaveBeenCalled();
  });

  it('can make the offer draft again before the offer is sent', async () => {
    const { service, automation } = build(baseCase({ status: 'offerDraft' }));
    await service.runStep('offer-1', 'offer');
    expect(automation.requestRun).toHaveBeenCalledWith(
      expect.objectContaining({ status: 'offerDraft' }),
      'offer',
      CANDIDATE,
    );
  });

  it('accepts with the typed name and asks the hiring side to settle the offer', async () => {
    const { service, published } = build(baseCase());
    const saved = await service.respond(true, '  alex   morgan ');
    expect(saved).toMatchObject({ status: 'accepted', responseName: 'alex   morgan' });
    expect(published).toEqual([
      {
        name: 'onboarding.offerResponded',
        payload: {
          onboardingCaseId: 'case-1',
          offerId: 'offer-1',
          hiringOrganizationId: TETHR,
          issuedByUserId: HR,
          response: 'accepted',
        },
      },
    ]);
  });

  it('refuses an answer signed with a different name', async () => {
    const { service } = build(baseCase());
    await expect(service.respond(true, 'Sam Rivera')).rejects.toBeInstanceOf(ValidationFailedError);
  });

  it('closes the login when the offer is declined', async () => {
    const { service, disableUser } = build(baseCase());
    await service.respond(false, 'Alex Morgan');
    expect(disableUser).toHaveBeenCalledWith(CANDIDATE);
  });

  it('does not let an offer be answered twice', async () => {
    const { service } = build(baseCase({ status: 'accepted' }));
    await expect(service.respond(false, 'Alex Morgan')).rejects.toBeInstanceOf(
      ValidationFailedError,
    );
  });

  it('only signs the contract after the form, once HR has sent it', async () => {
    const { service } = build(baseCase({ status: 'accepted', contractUrl: 'https://x.test/c' }));
    await expect(service.signContract('Alex Morgan')).rejects.toThrow(
      'Fill in the onboarding form first.',
    );
    const notSent = build(
      baseCase({
        status: 'accepted',
        formSubmittedAt: new Date(),
        contractUrl: 'https://x.test/c',
      }),
    );
    await expect(notSent.service.signContract('Alex Morgan')).rejects.toThrow(
      'Your contract is not ready yet.',
    );
    const ready = build(
      baseCase({
        status: 'accepted',
        formSubmittedAt: new Date(),
        contractUrl: 'https://x.test/c',
        contractSentAt: new Date(),
      }),
    );
    await expect(ready.service.signContract('Alex Morgan')).resolves.toMatchObject({
      contractSignedName: 'Alex Morgan',
    });
  });

  it('hides the contract from the candidate until HR sends it, but not from HR', () => {
    const made = baseCase({
      status: 'accepted',
      contractUrl: 'https://x.test/c',
      ndaUrl: 'https://x.test/n',
    });
    expect(toPreHireView(made)).toMatchObject({ contractUrl: null, ndaUrl: null });
    expect(
      toCaseView({
        onboarding: made,
        offerStatus: 'accepted',
        offerSentAt: new Date('2026-12-01T09:00:00.000Z'),
        employeeNumber: null,
        runs: [],
        invite: null,
        automationReady: true,
        inviteEmailAvailable: false,
      }),
    ).toMatchObject({
      contractUrl: 'https://x.test/c',
      ndaUrl: 'https://x.test/n',
      offerSentAt: '2026-12-01T09:00:00.000Z',
    });
    const sent = { ...made, contractSentAt: new Date() } as OnboardingCase;
    expect(toPreHireView(sent)).toMatchObject({
      contractUrl: 'https://x.test/c',
      ndaUrl: 'https://x.test/n',
      monthlySalary: 150_000,
      annualSalary: 1_800_000,
    });
  });

  it('lets HR mark a made contract as sent, once', async () => {
    const notMade = build(baseCase({ status: 'accepted' }));
    await expect(notMade.service.markContractSent('offer-1')).rejects.toThrow(
      'The contract is not made yet.',
    );
    const made = build(baseCase({ status: 'accepted', contractUrl: 'https://x.test/c' }));
    const sent = await made.service.markContractSent('offer-1');
    expect(sent.contractSentAt).toBeInstanceOf(Date);
    const signed = build(
      baseCase({
        status: 'accepted',
        contractUrl: 'https://x.test/c',
        contractSignedAt: new Date(),
      }),
    );
    await expect(signed.service.markContractSent('offer-1')).rejects.toThrow(
      'already signed the contract',
    );
  });

  it('makes the contract as soon as the details come in', async () => {
    const accepted = baseCase({ status: 'accepted', employeeId: 'employee-1' as never });
    const { service, automation, cases } = build(accepted);
    await service.recordFormSubmission('submission-1' as never);
    expect(cases.save).toHaveBeenCalledWith(
      expect.objectContaining({ formSubmissionId: 'submission-1' }),
    );
    expect(automation.requestRun).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'case-1' }),
      'contract',
      null,
    );
  });

  it('records why the contract could not start instead of sending it', async () => {
    const accepted = baseCase({ status: 'accepted', employeeId: 'employee-1' as never });
    const { service, automation } = build(accepted);
    (automation.workflowBlocker as jest.Mock).mockResolvedValue('Add the monthly salary first.');
    await service.recordFormSubmission('submission-1' as never);
    expect(automation.requestRun).not.toHaveBeenCalled();
    expect(automation.recordBlockedRun).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'case-1' }),
      'contract',
      null,
      'Add the monthly salary first.',
    );
  });

  it('keeps the offer’s own monthly figure in step with the salaries HR corrects', async () => {
    const { service } = build(baseCase({ status: 'accepted', salaryCurrency: 'USD' }));
    const saved = await service.setSalaries('offer-1', 2000, 560000);
    expect(saved).toMatchObject({
      monthlySalary: '2000.00',
      monthlySalaryUsd: '2000.00',
      monthlySalaryPkr: '560000.00',
    });
  });

  it('sets the one monthly salary in the offer currency and clears the other figure', async () => {
    const { service } = build(
      baseCase({
        status: 'accepted',
        salaryCurrency: 'PKR',
        monthlySalary: '60000.00',
        monthlySalaryUsd: '1000.00',
        monthlySalaryPkr: '60000.00',
      }),
    );
    const saved = await service.setMonthlySalary('offer-1', 65000);
    expect(saved).toMatchObject({
      monthlySalary: '65000.00',
      monthlySalaryPkr: '65000.00',
      monthlySalaryUsd: null,
    });
    await expect(service.setMonthlySalary('offer-1', 0)).rejects.toThrow('more than zero');
  });

  it('activates only when every step is done, switching the login to an employee', async () => {
    const incomplete = build(baseCase({ status: 'accepted', employeeId: 'employee-1' as never }));
    await expect(incomplete.service.activate('offer-1')).rejects.toThrow(
      'still waiting for the onboarding form, the signed contract',
    );

    const complete = build(
      baseCase({
        status: 'accepted',
        employeeId: 'employee-1' as never,
        formSubmittedAt: new Date(),
        contractSignedAt: new Date(),
      }),
    );
    await expect(complete.service.activate('offer-1')).resolves.toMatchObject({ status: 'active' });
    expect(complete.replaceSystemRole).toHaveBeenCalledWith(CANDIDATE, 'employee');
  });

  it('switches the portal off on HR’s request', async () => {
    const { service, disableUser } = build(baseCase());
    await expect(service.deactivate('offer-1', 'No-show')).resolves.toMatchObject({
      status: 'deactivated',
      deactivationReason: 'No-show',
    });
    expect(disableUser).toHaveBeenCalledWith(CANDIDATE);
  });

  it('refuses an answer after the offer has expired', async () => {
    const { service } = build(baseCase({ inviteExpiresAt: new Date(Date.now() - 1000) }));
    await expect(service.respond(true, 'Alex Morgan')).rejects.toThrow('This offer has expired');
  });

  it('only runs the contract once the form is in and the Employee ID is set', async () => {
    const noForm = build(baseCase({ status: 'accepted', employeeId: 'employee-1' as never }));
    await expect(noForm.service.runStep('offer-1', 'contract')).rejects.toThrow(
      'needs their onboarding form',
    );
    const offerAgain = build(baseCase({ status: 'accepted' }));
    await expect(offerAgain.service.runStep('offer-1', 'offer')).rejects.toThrow(
      'already been answered',
    );
  });

  it('honours only the latest, unexpired invite link', async () => {
    const stale = build(baseCase({ inviteNonce: 'nonce-2', firstSignedInAt: null }));
    await expect(stale.service.describeInvite('token')).rejects.toBeInstanceOf(
      ValidationFailedError,
    );

    const expired = build(
      baseCase({ firstSignedInAt: null, inviteExpiresAt: new Date(Date.now() - 1000) }),
    );
    await expect(expired.service.describeInvite('token')).rejects.toBeInstanceOf(
      ValidationFailedError,
    );

    const fresh = build(baseCase({ firstSignedInAt: null }));
    await expect(fresh.service.describeInvite('token')).resolves.toEqual({
      candidateName: 'Alex Morgan',
      employerName: 'Acme Robotics',
      email: 'alex@example.com',
      alreadySetUp: false,
    });
  });
});
