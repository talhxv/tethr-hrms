import { toId, type CandidateId, type OrganizationId, type UserId } from '@hrms/shared';
import type { DataSource, EntityManager } from 'typeorm';

import { ConflictError, ValidationFailedError } from '../../common/errors';
import type { AuditService } from '../../core/audit/audit.service';
import type { StorageService } from '../../core/documents/storage.service';
import type { DomainEventPublisher } from '../../core/events/domain-event-publisher.service';
import type { PlatformScopeService } from '../../core/tenancy/platform-scope.service';
import type { TenantContextService } from '../../core/tenancy/tenant-context.service';
import type { EmployeeService, HireStanding } from '../employee/employee.service';
import type { FormsService } from '../forms/forms.service';

import { CandidateDeletionService, type DeleteCandidateOptions } from './candidate-deletion.service';
import { Application } from './entities/application.entity';
import { Candidate } from './entities/candidate.entity';
import { JobPosting } from './entities/job-posting.entity';
import { Offer } from './entities/offer.entity';
import type { RecruitmentService } from './recruitment.service';

const HIRING_ORG = toId<OrganizationId>('org-tethr');
const EMPLOYER = toId<OrganizationId>('org-employer');
const CANDIDATE = toId<CandidateId>('candidate-1');
const OPERATOR = toId<UserId>('user-hr');

const ACTIVE_EMPLOYEE: HireStanding = {
  employeeNumber: 'TE-TET-0008',
  fullName: 'Alex Morgan',
  employmentStatus: 'active',
  exitType: null,
  reasons: ['They have signed their contract, so they are an employee now.'],
};

const build = (standing: HireStanding | null) => {
  const rows = new Map<unknown, unknown[]>([
    [Application, [{ id: 'application-1', jobPostingId: 'posting-1', formSubmissionId: null }]],
    [
      Offer,
      [{ id: 'offer-1', applicationId: 'application-1', status: 'accepted', hiredEmployeeId: 'employee-1' }],
    ],
    [
      JobPosting,
      [{ id: 'posting-1', sourceOrganizationId: EMPLOYER, sourceHiringRequestId: 'request-1' }],
    ],
  ]);
  const manager = {
    findOne: jest.fn((entity: unknown) =>
      Promise.resolve(entity === Candidate ? { id: CANDIDATE, source: 'manual' } : null),
    ),
    find: jest.fn((entity: unknown) => Promise.resolve(rows.get(entity) ?? [])),
    delete: jest.fn().mockResolvedValue({ affected: 1 }),
  } as unknown as EntityManager;
  const dataSource = {
    transaction: jest.fn((work: (m: EntityManager) => Promise<unknown>) => work(manager)),
  } as unknown as DataSource;
  const tenantContext = {
    getOrganizationId: jest.fn().mockReturnValue(HIRING_ORG),
  } as unknown as TenantContextService;
  const platformScope = {
    assertOperator: jest.fn().mockResolvedValue({ userId: OPERATOR }),
    switchTo: jest.fn((_scope: unknown, work: () => Promise<unknown>) => work()),
  } as unknown as PlatformScopeService;
  const employees = {
    hireStanding: jest.fn().mockResolvedValue(standing),
    removeUnusedHire: jest.fn().mockResolvedValue({ employeeNumber: 'TE-TET-0008' }),
    separate: jest.fn().mockResolvedValue({}),
  };
  const recruitment = { reopenAfterUndoneHire: jest.fn().mockResolvedValue(undefined) };
  const publisher = { publishWithin: jest.fn().mockResolvedValue(undefined) };
  const service = new CandidateDeletionService(
    dataSource,
    tenantContext,
    platformScope,
    employees as unknown as EmployeeService,
    recruitment as unknown as RecruitmentService,
    { deleteSubmissions: jest.fn().mockResolvedValue([]) } as unknown as FormsService,
    { deleteObject: jest.fn().mockResolvedValue(undefined) } as unknown as StorageService,
    publisher as unknown as DomainEventPublisher,
    { record: jest.fn().mockResolvedValue(undefined) } as unknown as AuditService,
  );
  return { service, manager, employees, recruitment, publisher };
};

const publishedOffers = (publisher: { publishWithin: jest.Mock }): unknown =>
  (publisher.publishWithin.mock.calls[0]?.[1] as { payload: { offers: unknown } }).payload.offers;

const keep = (exit: DeleteCandidateOptions['exit']): DeleteCandidateOptions => ({
  keepEmployees: true,
  exit,
});

describe('CandidateDeletionService.checkDeletion', () => {
  it('says when a hire is an employee now', async () => {
    const { service, manager } = build(ACTIVE_EMPLOYEE);

    await expect(service.checkDeletion(CANDIDATE)).resolves.toEqual([
      { employeeNumber: 'TE-TET-0008', fullName: 'Alex Morgan', exitType: null, standing: 'active' },
    ]);
    expect(manager.delete).not.toHaveBeenCalled();
  });

  it('tells an unused hire from an inactive employee', async () => {
    const unused = build({ ...ACTIVE_EMPLOYEE, reasons: [] });
    const inactive = build({
      ...ACTIVE_EMPLOYEE,
      employmentStatus: 'terminated',
      exitType: 'resignation',
      reasons: ['They are no longer an active employee.'],
    });

    await expect(unused.service.checkDeletion(CANDIDATE)).resolves.toEqual([
      expect.objectContaining({ standing: 'unused' }),
    ]);
    await expect(inactive.service.checkDeletion(CANDIDATE)).resolves.toEqual([
      expect.objectContaining({ standing: 'inactive', exitType: 'resignation' }),
    ]);
  });
});

describe('CandidateDeletionService.deleteCandidate', () => {
  it('undoes an unused hire and reopens its requisition', async () => {
    const { service, employees, recruitment, publisher } = build({ ...ACTIVE_EMPLOYEE, reasons: [] });

    await expect(service.deleteCandidate(CANDIDATE)).resolves.toEqual({
      removedEmployeeNumbers: ['TE-TET-0008'],
      keptEmployees: [],
    });
    expect(employees.removeUnusedHire).toHaveBeenCalled();
    expect(recruitment.reopenAfterUndoneHire).toHaveBeenCalled();
    expect(publishedOffers(publisher)).toEqual([
      expect.objectContaining({ offerId: 'offer-1', employeeKept: false }),
    ]);
  });

  it('refuses, deleting nothing, when the hire is an employee and keeping was not asked for', async () => {
    const { service, manager, employees } = build(ACTIVE_EMPLOYEE);

    await expect(service.deleteCandidate(CANDIDATE)).rejects.toThrow(ConflictError);
    expect(employees.separate).not.toHaveBeenCalled();
    expect(manager.delete).not.toHaveBeenCalled();
  });

  it('asks why an active employee is leaving before making them inactive', async () => {
    const { service, manager } = build(ACTIVE_EMPLOYEE);

    await expect(service.deleteCandidate(CANDIDATE, keep(null))).rejects.toThrow(
      ValidationFailedError,
    );
    expect(manager.delete).not.toHaveBeenCalled();
  });

  it('makes an active employee inactive, keeps their record and their onboarding', async () => {
    const { service, manager, employees, recruitment, publisher } = build(ACTIVE_EMPLOYEE);

    const result = await service.deleteCandidate(
      CANDIDATE,
      keep({ type: 'didNotJoin', reason: 'Took another offer', lastWorkingDay: '2026-12-14' as never }),
    );

    expect(result).toEqual({
      removedEmployeeNumbers: [],
      keptEmployees: [{ employeeNumber: 'TE-TET-0008', fullName: 'Alex Morgan', exitType: 'didNotJoin' }],
    });
    expect(employees.separate).toHaveBeenCalledWith(
      expect.objectContaining({
        employeeId: 'employee-1',
        type: 'didNotJoin',
        effectiveDate: '2026-12-14',
        reason: 'Took another offer',
        initiatedByUserId: OPERATOR,
      }),
      manager,
    );
    expect(employees.removeUnusedHire).not.toHaveBeenCalled();
    expect(recruitment.reopenAfterUndoneHire).not.toHaveBeenCalled();
    expect(publishedOffers(publisher)).toEqual([
      expect.objectContaining({ offerId: 'offer-1', employeeKept: true }),
    ]);
    expect(manager.delete).toHaveBeenCalledWith(Candidate, { id: CANDIDATE, organizationId: HIRING_ORG });
  });

  it('keeps an already inactive employee as they are', async () => {
    const { service, employees } = build({
      ...ACTIVE_EMPLOYEE,
      employmentStatus: 'terminated',
      exitType: 'resignation',
      reasons: ['They are no longer an active employee.'],
    });

    await expect(service.deleteCandidate(CANDIDATE, keep(null))).resolves.toEqual({
      removedEmployeeNumbers: [],
      keptEmployees: [{ employeeNumber: 'TE-TET-0008', fullName: 'Alex Morgan', exitType: 'resignation' }],
    });
    expect(employees.separate).not.toHaveBeenCalled();
  });
});
