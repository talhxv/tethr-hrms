import { toId, type OrganizationId, type UserId } from '@hrms/shared';

import type { AuthService } from '../../core/auth/auth.service';
import type { AuthorizationService } from '../../core/authz/authz.service';
import type { DomainEventPublisher } from '../../core/events/domain-event-publisher.service';
import type { PlatformScopeService } from '../../core/tenancy/platform-scope.service';
import type { TenantContextService } from '../../core/tenancy/tenant-context.service';
import type { TenantScopedRepository } from '../../core/tenancy/tenant-scoped.repository';
import type { AssignmentService } from '../assignment/assignment.service';
import type { EmployeeService } from '../employee/employee.service';
import type { OrganizationService } from '../organization/organization.service';
import type { PositionService } from '../position/position.service';

import { Application } from './entities/application.entity';
import { Candidate } from './entities/candidate.entity';
import { HiringRequest } from './entities/hiring-request.entity';
import { JobPosting } from './entities/job-posting.entity';
import { Offer } from './entities/offer.entity';
import { OfferService } from './offer.service';
import type { RecruitmentService } from './recruitment.service';

const TETHR = toId<OrganizationId>('org-tethr');
const CLIENT = toId<OrganizationId>('org-client');
const USER = toId<UserId>('user-1');
const OFFER_ID = 'offer-1';

const buildService = (
  options: {
    offers?: Partial<Offer>[];
    offer?: Partial<Offer>;
    posting?: Partial<JobPosting>;
    // The employer workspace's login for the candidate's email, if any.
    login?: { employeeId: string | null; status: string } | null;
    // Whether that login holds nothing but the new hire portal role.
    portalOnly?: boolean;
  } = {},
) => {
  const offer = {
    id: OFFER_ID,
    organizationId: TETHR,
    applicationId: 'application-1',
    baseSalary: '2500.00',
    salaryCurrency: 'USD',
    startDate: '2026-10-01',
    probationDays: 90,
    noticePeriodDays: 30,
    extras: [],
    status: 'sent',
    sentAt: new Date(),
    respondedAt: null,
    hiredEmployeeId: null,
    notes: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    ...options.offer,
  } as Offer;
  const application = {
    id: 'application-1',
    candidateId: 'candidate-1',
    jobPostingId: 'posting-1',
    stage: 'offer',
    outcome: 'active',
  } as Application;
  const candidate = {
    id: 'candidate-1',
    fullName: 'Grace Hopper',
    email: 'grace@example.com',
  } as Candidate;
  const posting = {
    id: 'posting-1',
    title: 'Staff Engineer',
    sourceOrganizationId: CLIENT,
    sourceHiringRequestId: 'request-1',
    isPublished: true,
    ...options.posting,
  } as unknown as JobPosting;

  type FakeManager = {
    findOne: jest.Mock;
    save: jest.Mock;
    create: jest.Mock;
    transaction: jest.Mock;
  };
  const manager: FakeManager = {
    findOne: jest.fn((entity: unknown) => {
      if (entity === Offer) return Promise.resolve(offer);
      if (entity === Application) return Promise.resolve(application);
      if (entity === Candidate) return Promise.resolve(candidate);
      if (entity === JobPosting) return Promise.resolve(posting);
      return Promise.resolve(null);
    }),
    save: jest.fn((value: unknown) => {
      if (value && typeof value === 'object' && 'baseSalary' in value) {
        return Promise.resolve({ id: OFFER_ID, ...(value as object) });
      }
      return Promise.resolve(value);
    }),
    create: jest.fn((_entity: unknown, value: unknown) => value),
    transaction: jest.fn(),
  };
  // Nested transactions are savepoints in TypeORM; run the callback inline.
  manager.transaction.mockImplementation((work: (inner: FakeManager) => Promise<unknown>) =>
    work(manager),
  );
  const dataSource = {
    transaction: jest.fn((work: (inner: FakeManager) => Promise<unknown>) => work(manager)),
  };

  const offers = {
    find: jest.fn().mockResolvedValue(options.offers ?? []),
    findById: jest.fn().mockResolvedValue(offer),
    create: jest.fn((value: unknown) => value),
    save: jest.fn((value: Record<string, unknown>) => Promise.resolve({ id: OFFER_ID, ...value })),
  } as unknown as TenantScopedRepository<Offer>;
  const applications = {
    findById: jest.fn().mockResolvedValue(application),
    save: jest.fn((value: unknown) => Promise.resolve(value)),
  } as unknown as TenantScopedRepository<Application>;
  const candidates = {
    findById: jest.fn().mockResolvedValue(candidate),
  } as unknown as TenantScopedRepository<Candidate>;
  const postings = {
    findById: jest.fn().mockResolvedValue(posting),
    save: jest.fn((value: unknown) => Promise.resolve(value)),
  } as unknown as TenantScopedRepository<JobPosting>;
  const employees = {
    create: jest.fn().mockResolvedValue({ id: 'employee-1' }),
    getById: jest.fn().mockResolvedValue({ id: 'employee-9', employeeNumber: 'TE-TET-0008' }),
  } as unknown as EmployeeService;
  const positions = {
    ensureByTitle: jest.fn().mockResolvedValue({ id: 'position-1', status: 'open' }),
    setStatus: jest.fn().mockResolvedValue(undefined),
  } as unknown as PositionService;
  const assignments = {
    create: jest.fn().mockResolvedValue({ id: 'assignment-1' }),
  } as unknown as AssignmentService;
  const publisher = {
    publishWithin: jest.fn().mockResolvedValue(undefined),
  } as unknown as DomainEventPublisher;
  const recruitment = {
    updateHiringRequest: jest
      .fn()
      .mockResolvedValue({ id: 'request-1', status: 'filled', positionId: 'position-1' }),
    linkPositionForRequest: jest.fn().mockResolvedValue(true),
  } as unknown as RecruitmentService;
  const platformScope = {
    assertOperator: jest.fn().mockResolvedValue({ organizationId: TETHR }),
    switchTo: jest.fn((_input: unknown, work: () => Promise<unknown>) => work()),
  } as unknown as PlatformScopeService;
  const tenantContext = {
    getOrganizationId: jest.fn().mockReturnValue(TETHR),
    getUserId: jest.fn().mockReturnValue('user-hr'),
    run: jest.fn((_context: unknown, work: () => unknown) => work()),
  } as unknown as TenantContextService;
  // Each workspace's default currency: Tethr pays in PKR, clients in USD.
  const organizations = {
    getById: jest.fn((id: string) =>
      Promise.resolve({
        id,
        displayName: id === TETHR ? 'Tethr' : 'Acme Robotics',
        defaultCurrency: id === TETHR ? 'PKR' : 'USD',
      }),
    ),
  } as unknown as OrganizationService;
  const auth = {
    findUserByEmail: jest
      .fn()
      .mockResolvedValue(options.login ? { id: 'user-existing', ...options.login } : null),
  } as unknown as AuthService;
  const authorization = {
    holdsOnlySystemRole: jest.fn().mockResolvedValue(options.portalOnly ?? true),
  } as unknown as AuthorizationService;

  return {
    service: new OfferService(
      offers,
      applications,
      candidates,
      postings,
      employees,
      positions,
      assignments,
      publisher,
      recruitment,
      platformScope,
      dataSource as never,
      tenantContext,
      organizations,
      auth,
      authorization,
    ),
    manager,
    dataSource,
    offers,
    applications,
    postings,
    employees,
    positions,
    assignments,
    publisher,
    recruitment,
    platformScope,
    tenantContext,
    auth,
  };
};

describe('OfferService', () => {
  it('creates a database draft and atomically requests its Gmail draft', async () => {
    const { service, manager, dataSource, publisher } = buildService();

    const record = await service.createOffer({
      applicationId: 'application-1',
      baseSalary: 90000,
      salaryCurrency: 'usd',
      startDate: '2026-10-01',
    });

    expect(record.offer).toMatchObject({ status: 'draft', sentAt: null });
    expect(dataSource.transaction).toHaveBeenCalledTimes(1);
    expect(publisher.publishWithin).toHaveBeenCalledWith(manager, {
      name: 'offer.created',
      payload: {
        offerId: OFFER_ID,
        applicationId: 'application-1',
        createdByUserId: 'user-hr',
      },
    });
  });

  it('makes the offer in the employer’s currency without asking for one', async () => {
    const tethrHire = buildService({ posting: { sourceOrganizationId: TETHR } });
    const tethrOffer = await tethrHire.service.createOffer({
      applicationId: 'application-1',
      baseSalary: 60000,
      startDate: '2026-12-31',
    });
    expect(tethrOffer.offer.salaryCurrency).toBe('PKR');

    const clientHire = buildService();
    const clientOffer = await clientHire.service.createOffer({
      applicationId: 'application-1',
      baseSalary: 1000,
      startDate: '2026-12-31',
    });
    expect(clientOffer.offer.salaryCurrency).toBe('USD');
  });

  it('refuses a currency that is not the employer’s', async () => {
    const { service, publisher } = buildService({ posting: { sourceOrganizationId: TETHR } });

    await expect(
      service.createOffer({
        applicationId: 'application-1',
        baseSalary: 1000,
        salaryCurrency: 'USD',
        startDate: '2026-12-31',
      }),
    ).rejects.toThrow('Offers for this employer are made in PKR');
    expect(publisher.publishWithin).not.toHaveBeenCalled();
  });

  it('refuses an offer whose email is already a current employee’s login at the employer', async () => {
    const { service, auth, tenantContext, platformScope, dataSource } = buildService({
      login: { employeeId: 'employee-9', status: 'active' },
    });

    await expect(
      service.createOffer({ applicationId: 'application-1', baseSalary: 1000, startDate: '2026-12-31' }),
    ).rejects.toThrow(
      'This email already signs in to Acme Robotics as employee TE-TET-0008, so the offer can’t get a portal link. Use a different email for this candidate.',
    );
    // Looked up in the employer's workspace, after the operator guard.
    expect(platformScope.assertOperator).toHaveBeenCalled();
    expect(tenantContext.run).toHaveBeenCalledWith(
      expect.objectContaining({ organizationId: CLIENT }),
      expect.any(Function),
    );
    expect(auth.findUserByEmail).toHaveBeenCalledWith('grace@example.com');
    // No offer, so no Gmail draft and nothing to withdraw.
    expect(dataSource.transaction).not.toHaveBeenCalled();
  });

  it('refuses an offer whose email still belongs to a former employee’s switched-off login', async () => {
    const { service, publisher } = buildService({
      posting: { sourceOrganizationId: TETHR },
      login: { employeeId: 'employee-9', status: 'disabled' },
    });

    await expect(
      service.createOffer({ applicationId: 'application-1', baseSalary: 60000, startDate: '2026-12-31' }),
    ).rejects.toThrow(
      'This email belongs to former employee TE-TET-0008 at Tethr, whose login is switched off, so the offer can’t get a portal link.',
    );
    expect(publisher.publishWithin).not.toHaveBeenCalled();
  });

  it('makes the offer when the email’s login is not an employee’s', async () => {
    const { service, publisher } = buildService({
      posting: { sourceOrganizationId: TETHR },
      login: { employeeId: null, status: 'invited' },
    });

    await service.createOffer({ applicationId: 'application-1', baseSalary: 60000, startDate: '2026-12-31' });

    expect(publisher.publishWithin).toHaveBeenCalled();
  });

  it('makes the offer when the email’s portal login was switched off with an earlier offer', async () => {
    const { service, publisher } = buildService({
      posting: { sourceOrganizationId: TETHR },
      login: { employeeId: null, status: 'disabled' },
      portalOnly: true,
    });

    await service.createOffer({ applicationId: 'application-1', baseSalary: 60000, startDate: '2026-12-31' });

    expect(publisher.publishWithin).toHaveBeenCalled();
  });

  it('refuses an offer whose email is a staff login that was switched off', async () => {
    const { service, dataSource } = buildService({
      posting: { sourceOrganizationId: TETHR },
      login: { employeeId: null, status: 'disabled' },
      portalOnly: false,
    });

    await expect(
      service.createOffer({ applicationId: 'application-1', baseSalary: 60000, startDate: '2026-12-31' }),
    ).rejects.toThrow(
      'This email belongs to a staff login at Tethr that is switched off, so the offer can’t get a portal link.',
    );
    expect(dataSource.transaction).not.toHaveBeenCalled();
  });

  it('refuses a second active offer for the same application', async () => {
    const { service } = buildService({ offers: [{ status: 'sent' } as Offer] });

    await expect(
      service.createOffer({
        applicationId: 'application-1',
        baseSalary: 90000,
        salaryCurrency: 'usd',
        startDate: '2026-10-01',
      }),
    ).rejects.toThrow('already has an active offer');
  });

  it('refuses a new offer once the application has an accepted one', async () => {
    const { service, publisher } = buildService({ offers: [{ status: 'accepted' } as Offer] });

    await expect(
      service.createOffer({
        applicationId: 'application-1',
        baseSalary: 1800,
        salaryCurrency: 'USD',
        startDate: '2026-12-15',
      }),
    ).rejects.toThrow('already accepted an offer');
    expect(publisher.publishWithin).not.toHaveBeenCalled();
  });

  it('announces a withdrawn offer so onboarding can close the candidate’s portal', async () => {
    const { service, manager, publisher } = buildService({ offer: { status: 'draft' } });
    (manager.findOne as jest.Mock).mockImplementation((entity: unknown) =>
      Promise.resolve(
        entity === Offer
          ? { id: OFFER_ID, applicationId: 'application-1', status: 'draft' }
          : entity === Application
            ? { id: 'application-1', stage: 'interviewing', outcome: 'active' }
            : null,
      ),
    );

    await service.withdraw(OFFER_ID);

    expect(publisher.publishWithin).toHaveBeenCalledWith(manager, {
      name: 'offer.withdrawn',
      payload: { offerId: OFFER_ID, applicationId: 'application-1', withdrawnByUserId: 'user-hr' },
    });
  });

  it('only sends a draft', async () => {
    const { service } = buildService({ offer: { status: 'accepted' } });

    await expect(service.send(OFFER_ID)).rejects.toThrow('Only a draft offer can be sent');
  });

  it('moves the application to the offer stage when the offer is sent', async () => {
    const { service, manager } = buildService({ offer: { status: 'draft' } });
    (manager.findOne as jest.Mock).mockImplementation((entity: unknown, options: unknown) =>
      Promise.resolve(
        entity === Offer
          ? { id: OFFER_ID, applicationId: 'application-1', status: 'draft' }
          : entity === Application
            ? { id: 'application-1', stage: 'interviewing', outcome: 'active' }
            : options,
      ),
    );

    await service.send(OFFER_ID);

    expect(manager.save).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'application-1', stage: 'offer' }),
    );
  });

  it('announces the sent offer so pre-hire onboarding can open the candidate’s case', async () => {
    const { service, manager, publisher } = buildService({ offer: { status: 'draft' } });
    (manager.findOne as jest.Mock).mockImplementation((entity: unknown) =>
      Promise.resolve(
        entity === Offer
          ? { id: OFFER_ID, applicationId: 'application-1', status: 'draft' }
          : entity === Application
            ? { id: 'application-1', stage: 'interviewing', outcome: 'active' }
            : null,
      ),
    );

    await service.send(OFFER_ID);

    expect(publisher.publishWithin).toHaveBeenCalledWith(manager, {
      name: 'offer.sent',
      payload: { offerId: OFFER_ID, applicationId: 'application-1', sentByUserId: 'user-hr' },
    });
  });

  it('declining ends the application as withdrawn in the same transaction', async () => {
    const { service, manager } = buildService();
    (manager.findOne as jest.Mock).mockImplementation((entity: unknown) =>
      Promise.resolve(
        entity === Offer
          ? { id: OFFER_ID, applicationId: 'application-1', status: 'sent' }
          : entity === Application
            ? { id: 'application-1', stage: 'offer', outcome: 'active' }
            : null,
      ),
    );

    await service.decline(OFFER_ID, 'Accepted another role');

    expect(manager.save).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'application-1', outcome: 'withdrawn' }),
    );
  });

  it('withdrawing ends the application as rejected in the same transaction', async () => {
    const { service, manager } = buildService();
    (manager.findOne as jest.Mock).mockImplementation((entity: unknown) =>
      Promise.resolve(
        entity === Offer
          ? { id: OFFER_ID, applicationId: 'application-1', status: 'sent' }
          : entity === Application
            ? { id: 'application-1', stage: 'offer', outcome: 'active' }
            : null,
      ),
    );

    await service.withdraw(OFFER_ID);

    expect(manager.save).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'application-1', outcome: 'rejected' }),
    );
  });

  it('never rewrites an application that already hired', async () => {
    const { service, manager } = buildService();
    (manager.findOne as jest.Mock).mockImplementation((entity: unknown) =>
      Promise.resolve(
        entity === Offer
          ? { id: OFFER_ID, applicationId: 'application-1', status: 'sent' }
          : entity === Application
            ? { id: 'application-1', stage: 'hired', outcome: 'hired' }
            : null,
      ),
    );

    await service.withdraw(OFFER_ID);

    expect(manager.save).not.toHaveBeenCalledWith(expect.objectContaining({ outcome: 'rejected' }));
  });

  it('acceptance locks the offer, hires into the client workspace, and closes the loop in one transaction', async () => {
    const {
      service,
      manager,
      employees,
      positions,
      assignments,
      publisher,
      recruitment,
      platformScope,
    } = buildService();

    const accepted = await service.accept(OFFER_ID, USER);

    expect(publisher.publishWithin).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        name: 'offer.accepted',
        payload: expect.objectContaining({
          offerId: OFFER_ID,
          employeeId: 'employee-1',
          annualAmount: 30000,
          currency: 'USD',
          effectiveDate: '2026-10-01',
          acceptedByUserId: USER,
        }),
      }),
    );

    expect(platformScope.assertOperator).toHaveBeenCalled();
    expect(manager.findOne).toHaveBeenCalledWith(
      Offer,
      expect.objectContaining({ lock: { mode: 'pessimistic_write' } }),
    );
    expect(employees.create).toHaveBeenCalledWith(
      expect.objectContaining({
        firstName: 'Grace',
        lastName: 'Hopper',
        workEmail: 'grace@example.com',
        roleTitle: 'Staff Engineer',
        hireDate: '2026-10-01',
        // Offer probationDays 90 from a 2026-10-01 start.
        probationEndDate: '2026-12-30',
        workerType: 'permanent',
      }),
      expect.anything(),
    );
    expect(accepted.employeeId).toBe('employee-1');
    expect(manager.save).toHaveBeenCalledWith(
      expect.objectContaining({ id: OFFER_ID, status: 'accepted', hiredEmployeeId: 'employee-1' }),
    );
    expect(manager.save).toHaveBeenCalledWith(
      expect.objectContaining({ stage: 'hired', outcome: 'hired' }),
    );
    expect(manager.save).toHaveBeenCalledWith(expect.objectContaining({ isPublished: false }));
    expect(recruitment.updateHiringRequest).toHaveBeenCalledWith(
      expect.objectContaining({ status: 'filled', actor: 'tethr', manager: expect.anything() }),
    );
    // The request's authoritative link wins: the title-resolved position is
    // never used when a linked position exists.
    expect(positions.ensureByTitle).not.toHaveBeenCalled();
    expect(positions.setStatus).toHaveBeenCalledWith('position-1', 'filled', expect.anything());
    // The joiner is assigned from the offer's start date on the filled position.
    expect(assignments.create).toHaveBeenCalledWith(
      expect.objectContaining({
        employeeId: 'employee-1',
        positionId: 'position-1',
        validFrom: '2026-10-01',
        assignmentType: 'primary',
        isPrimary: true,
        reportsToEmployeeId: null,
      }),
      expect.anything(),
    );
  });

  it('creates no assignment when the hire fails', async () => {
    const { service, employees, assignments } = buildService();
    (employees.create as jest.Mock).mockRejectedValue(new Error('hire write failed'));

    await expect(service.accept(OFFER_ID, USER)).rejects.toThrow('hire write failed');

    expect(assignments.create).not.toHaveBeenCalled();
  });

  it('falls back to the title lookup only when the request has no linked position', async () => {
    const { service, positions, recruitment, manager } = buildService();
    (recruitment.updateHiringRequest as jest.Mock).mockResolvedValue({
      id: 'request-1',
      status: 'filled',
      positionId: null,
    });

    await service.accept(OFFER_ID, USER);

    expect(positions.ensureByTitle).toHaveBeenCalledWith('Staff Engineer', expect.anything());
    expect(positions.setStatus).toHaveBeenCalledWith('position-1', 'filled', expect.anything());
    // The link is recorded through recruitment's conditional helper so only
    // positionId is written and the linkPosition audit commits in this
    // transaction.
    expect(recruitment.linkPositionForRequest).toHaveBeenCalledWith(
      {
        hiringRequestId: 'request-1',
        positionId: 'position-1',
        expectedStatus: 'filled',
      },
      manager,
    );
  });

  it('a directly posted role fills its title’s position and touches no hiring request', async () => {
    const { service, positions, recruitment, assignments, platformScope } = buildService({
      posting: { sourceHiringRequestId: null, sourceOrganizationId: TETHR },
    });

    await service.accept(OFFER_ID, USER);

    expect(recruitment.updateHiringRequest).not.toHaveBeenCalled();
    expect(recruitment.linkPositionForRequest).not.toHaveBeenCalled();
    expect(positions.ensureByTitle).toHaveBeenCalledWith('Staff Engineer', expect.anything());
    expect(positions.setStatus).toHaveBeenCalledWith('position-1', 'filled', expect.anything());
    expect(assignments.create).toHaveBeenCalledWith(
      expect.objectContaining({ employeeId: 'employee-1', positionId: 'position-1' }),
      expect.anything(),
    );
    // The hire lands in the posting's chosen workspace (Tethr here).
    expect(platformScope.switchTo).toHaveBeenCalledWith(
      expect.objectContaining({ organizationId: TETHR }),
      expect.any(Function),
      expect.anything(),
    );
  });

  it('fills the request’s actual position when the fallback link loses the race', async () => {
    const { service, positions, recruitment, manager } = buildService();
    (recruitment.updateHiringRequest as jest.Mock).mockResolvedValue({
      id: 'request-1',
      status: 'filled',
      positionId: null,
    });
    // A competing transaction linked the request to another position first.
    (recruitment.linkPositionForRequest as jest.Mock).mockResolvedValue(false);
    const routeToFixtures = (manager.findOne as jest.Mock).getMockImplementation() as (
      entity: unknown,
    ) => unknown;
    (manager.findOne as jest.Mock).mockImplementation((entity: unknown) =>
      entity === HiringRequest
        ? Promise.resolve({ id: 'request-1', status: 'filled', positionId: 'position-9' })
        : routeToFixtures(entity),
    );

    await service.accept(OFFER_ID, USER);

    // The title-resolved position is never filled; the request's actual link is.
    expect(positions.setStatus).not.toHaveBeenCalledWith('position-1', 'filled', expect.anything());
    expect(positions.setStatus).toHaveBeenCalledWith('position-9', 'filled', expect.anything());
  });

  it('reads the offer under a write lock in every status transition', async () => {
    const draft = buildService({ offer: { status: 'draft' } });
    await draft.service.send(OFFER_ID);
    expect(draft.manager.findOne).toHaveBeenCalledWith(
      Offer,
      expect.objectContaining({ lock: { mode: 'pessimistic_write' } }),
    );

    const withdrawn = buildService({ offer: { status: 'sent' } });
    await withdrawn.service.withdraw(OFFER_ID);
    expect(withdrawn.manager.findOne).toHaveBeenCalledWith(
      Offer,
      expect.objectContaining({ lock: { mode: 'pessimistic_write' } }),
    );

    const declined = buildService({ offer: { status: 'sent' } });
    await declined.service.decline(OFFER_ID);
    expect(declined.manager.findOne).toHaveBeenCalledWith(
      Offer,
      expect.objectContaining({ lock: { mode: 'pessimistic_write' } }),
    );
  });

  it('refuses acceptance of an offer that was never sent', async () => {
    const { service } = buildService({ offer: { status: 'draft' } });

    await expect(service.accept(OFFER_ID, USER)).rejects.toThrow(
      'Only a sent offer can be accepted',
    );
  });
});
