import { toId, type EmployeeId, type OrganizationId, type UserId } from '@hrms/shared';
import type { DataSource, EntityManager } from 'typeorm';

import { ConflictError, ValidationFailedError } from '../../common/errors';
import type { AuditService } from '../../core/audit/audit.service';
import type { DomainEventPublisher } from '../../core/events/domain-event-publisher.service';
import type { RemovalGuards } from '../../core/events/removal-guards.service';
import type { TenantContextService } from '../../core/tenancy/tenant-context.service';
import type { TenantScopedRepository } from '../../core/tenancy/tenant-scoped.repository';

import { EmployeeService } from './employee.service';
import type { Employee } from './entities/employee.entity';

const ORG = toId<OrganizationId>('org-1');
const EMPLOYEE = toId<EmployeeId>('emp-1');

const isoDaysFromToday = (days: number): string =>
  new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);

const buildService = (employee: Partial<Employee>, guardRefusal: string | null = null) => {
  const manager = {
    findOne: jest.fn((entity: unknown) =>
      (entity as { name?: string }).name === 'EmployeeOffboardingTask'
        ? Promise.resolve(null)
        : Promise.resolve(employee),
    ),
    create: jest.fn((_entity: unknown, data: unknown) => data),
    save: jest.fn((value: Record<string, unknown>) =>
      Promise.resolve({ id: `saved-${value.taskKey ?? 'row'}`, ...value }),
    ),
    delete: jest.fn().mockResolvedValue({ affected: 1 }),
  } as unknown as EntityManager;
  const dataSource = {
    transaction: jest.fn((callback: (m: EntityManager) => Promise<unknown>) => callback(manager)),
  } as unknown as DataSource;
  const publisher = {
    publishWithin: jest.fn().mockResolvedValue(undefined),
  } as unknown as DomainEventPublisher;
  const tenantContext = {
    getOrganizationId: jest.fn().mockReturnValue(ORG),
  } as unknown as TenantContextService;
  const audit = { record: jest.fn().mockResolvedValue(undefined) } as unknown as AuditService;
  const removalGuards = {
    assertRemovable: jest.fn(() =>
      guardRefusal ? Promise.reject(new ConflictError(guardRefusal)) : Promise.resolve(),
    ),
    reasons: jest.fn().mockResolvedValue(guardRefusal ? [guardRefusal] : []),
  } as unknown as RemovalGuards;

  const service = new EmployeeService(
    {} as TenantScopedRepository<Employee>,
    dataSource,
    publisher,
    tenantContext,
    audit,
    removalGuards,
  );
  return { service, publisher, manager, audit, removalGuards, dataSource };
};

describe('EmployeeService.removeUnusedHire', () => {
  const hire = { id: EMPLOYEE, organizationId: ORG, employeeNumber: 'TE-TET-0008', hireDate: '2027-01-04' };

  it('removes an unused hire and announces it', async () => {
    const { service, manager, publisher, audit } = buildService(hire);

    const result = await service.removeUnusedHire(EMPLOYEE, 'Candidate deleted', manager);

    expect(result).toEqual({ employeeNumber: 'TE-TET-0008' });
    const deletedEntities = (manager.delete as jest.Mock).mock.calls.map(
      ([entity]: [{ name: string }]) => entity.name,
    );
    expect(deletedEntities).toEqual([
      'EmployeeEducation',
      'EmployeeWorkHistory',
      'EmployeePersonalDetails',
      'EmployeeProfile',
      'Employee',
    ]);
    expect(publisher.publishWithin).toHaveBeenCalledWith(manager, {
      name: 'employee.removed',
      payload: { employeeId: EMPLOYEE, employeeNumber: 'TE-TET-0008', reason: 'Candidate deleted' },
    });
    expect(audit.record).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'removeUnusedHire', resourceId: EMPLOYEE }),
      manager,
    );
  });

  it('removes nothing when another module still holds records for them', async () => {
    const { service, manager, publisher } = buildService(hire, 'They have check-ins.');

    await expect(service.removeUnusedHire(EMPLOYEE, 'Candidate deleted', manager)).rejects.toThrow(
      'They have check-ins.',
    );
    expect(manager.delete).not.toHaveBeenCalled();
    expect(publisher.publishWithin).not.toHaveBeenCalled();
  });
});

const separateInput = (effectiveDate: string) => ({
  employeeId: EMPLOYEE,
  type: 'termination' as const,
  effectiveDate,
  reason: 'resignation',
  reasonForLeaving: 'resignation',
});

describe('EmployeeService.separate', () => {
  it('rejects an employee that is already terminated', async () => {
    const { service, publisher, manager } = buildService({ employmentStatus: 'terminated' });

    await expect(service.separate(separateInput(isoDaysFromToday(0)))).rejects.toThrow(
      ConflictError,
    );
    expect(manager.save).not.toHaveBeenCalled();
    expect(publisher.publishWithin).not.toHaveBeenCalled();
  });

  it('rejects a future effective date without changing state', async () => {
    const { service, publisher, manager } = buildService({ employmentStatus: 'active' });

    await expect(service.separate(separateInput(isoDaysFromToday(1)))).rejects.toThrow(
      ValidationFailedError,
    );
    expect(manager.save).not.toHaveBeenCalled();
    expect(publisher.publishWithin).not.toHaveBeenCalled();
  });

  it('applies a past-dated termination and seeds the offboarding tasks', async () => {
    const { service, publisher, manager } = buildService({
      id: EMPLOYEE,
      employmentStatus: 'active',
    });

    await service.separate(separateInput(isoDaysFromToday(-1)));

    expect(publisher.publishWithin).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ name: 'employee.terminated' }),
    );
    // Employee + separation + six offboarding tasks.
    expect(manager.save).toHaveBeenCalledTimes(8);
  });

  it('applies a termination dated today', async () => {
    const { service, publisher } = buildService({ id: EMPLOYEE, employmentStatus: 'active' });

    await service.separate(separateInput(isoDaysFromToday(0)));

    expect(publisher.publishWithin).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ name: 'employee.terminated' }),
    );
  });

  it('locks the employee row before separating', async () => {
    const { service, manager } = buildService({ id: EMPLOYEE, employmentStatus: 'active' });

    await service.separate(separateInput(isoDaysFromToday(-1)));

    expect(manager.findOne).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ lock: { mode: 'pessimistic_write' } }),
    );
  });
});

describe('EmployeeService.updateRoleTitle', () => {
  it('writes the audit inside the caller transaction', async () => {
    const { service, manager, audit } = buildService({
      id: EMPLOYEE,
      employmentStatus: 'active',
    });
    const actor = toId<UserId>('user-1');

    await service.updateRoleTitle(EMPLOYEE, 'Engineering lead', actor, manager);

    expect(audit.record).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'update', resourceId: EMPLOYEE }),
      manager,
    );
  });
});
describe('EmployeeService.separate inside a caller transaction', () => {
  it('joins the caller transaction and writes the audits there', async () => {
    const { service, manager, dataSource, audit } = buildService({
      id: EMPLOYEE,
      employmentStatus: 'active',
    });

    await service.separate(separateInput(isoDaysFromToday(0)), manager);

    expect(dataSource.transaction).not.toHaveBeenCalled();
    expect(audit.record).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'terminate', resourceId: EMPLOYEE }),
      manager,
    );
  });

  it('creates no offboarding tasks for someone who never joined', async () => {
    const { service, manager, publisher } = buildService({
      id: EMPLOYEE,
      employmentStatus: 'active',
    });

    await service.separate(
      { ...separateInput(isoDaysFromToday(0)), type: 'didNotJoin' as const },
      manager,
    );

    // Employee + separation only.
    expect(manager.save).toHaveBeenCalledTimes(2);
    expect(publisher.publishWithin).toHaveBeenCalledWith(
      manager,
      expect.objectContaining({ name: 'employee.terminated' }),
    );
  });
});

describe('EmployeeService.hireStanding', () => {
  const employee = {
    id: EMPLOYEE,
    organizationId: ORG,
    employeeNumber: 'TE-TET-0008',
    firstName: 'Alex',
    lastName: 'Morgan',
    employmentStatus: 'terminated' as const,
  };

  it('reports an unused hire with no reasons', async () => {
    const { service, manager } = buildService(employee);
    (manager.findOne as jest.Mock).mockImplementation((entity: { name: string }) =>
      Promise.resolve(entity.name === 'Employee' ? { ...employee, employmentStatus: 'active' } : null),
    );

    await expect(service.hireStanding(EMPLOYEE, manager)).resolves.toEqual({
      employeeNumber: 'TE-TET-0008',
      fullName: 'Alex Morgan',
      employmentStatus: 'active',
      exitType: null,
      reasons: [],
    });
  });

  it('reports why a real employee stays, with their latest exit', async () => {
    const { service, manager } = buildService(employee, 'They are no longer an active employee.');
    (manager.findOne as jest.Mock).mockImplementation((entity: { name: string }) =>
      Promise.resolve(
        entity.name === 'Employee'
          ? employee
          : entity.name === 'EmployeeSeparation'
            ? { type: 'resignation' }
            : null,
      ),
    );

    await expect(service.hireStanding(EMPLOYEE, manager)).resolves.toEqual({
      employeeNumber: 'TE-TET-0008',
      fullName: 'Alex Morgan',
      employmentStatus: 'terminated',
      exitType: 'resignation',
      reasons: ['They are no longer an active employee.'],
    });
  });

  it('is null once the employee is gone', async () => {
    const { service, manager } = buildService(employee);
    (manager.findOne as jest.Mock).mockResolvedValue(null);

    await expect(service.hireStanding(EMPLOYEE, manager)).resolves.toBeNull();
  });
});
