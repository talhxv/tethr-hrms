import {
  toId,
  type EmployeeId,
  type EmployeeSeparationId,
  type EmploymentStatus,
  type HolidayCalendarId,
  type IsoDate,
  type Salutation,
  type SeparationType,
  type UserId,
  type WorkerType,
} from '@hrms/shared';
import { Inject, Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, type EntityManager } from 'typeorm';

import { ConflictError, NotFoundError, ValidationFailedError } from '../../common/errors';
import { AuditService } from '../../core/audit/audit.service';
import { DomainEventPublisher } from '../../core/events/domain-event-publisher.service';
import { RemovalGuards } from '../../core/events/removal-guards.service';
import { TenantContextService } from '../../core/tenancy/tenant-context.service';
import { TenantScopedRepository } from '../../core/tenancy/tenant-scoped.repository';

import { EMPLOYEE_REPOSITORY } from './employee.tokens';
import { EmployeeEducation } from './entities/employee-education.entity';
import { EmployeeOffboardingTask } from './entities/employee-offboarding-task.entity';
import { EmployeePersonalDetails } from './entities/employee-personal-details.entity';
import { EmployeeProfile } from './entities/employee-profile.entity';
import { EmployeeSeparation } from './entities/employee-separation.entity';
import { EmployeeWorkHistory } from './entities/employee-work-history.entity';
import { Employee } from './entities/employee.entity';

const todayIso = (): IsoDate => new Date().toISOString().slice(0, 10);

type CreateEmployeeData = {
  readonly employeeNumber: string;
  readonly firstName: string;
  readonly lastName: string;
  readonly middleName?: string | null;
  readonly salutation?: Salutation | null;
  readonly workEmail?: string | null;
  readonly roleTitle?: string | null;
  readonly dateOfBirth?: IsoDate | null;
  readonly probationEndDate?: IsoDate | null;
  readonly hireDate: IsoDate;
  readonly scheduledConfirmationDate?: IsoDate | null;
  readonly finalConfirmationDate?: IsoDate | null;
  readonly contractEndDate?: IsoDate | null;
  readonly noticePeriodDays?: number | null;
  readonly retirementDate?: IsoDate | null;
  readonly holidayCalendarId?: HolidayCalendarId | null;
  readonly workerType?: WorkerType;
};

type UpdateEmployeeData = {
  readonly firstName?: string | null;
  readonly middleName?: string | null;
  readonly lastName?: string | null;
  readonly salutation?: Salutation | null;
  readonly workEmail?: string | null;
  readonly roleTitle?: string | null;
  readonly dateOfBirth?: IsoDate | null;
  readonly probationEndDate?: IsoDate | null;
  readonly hireDate?: IsoDate | null;
  readonly scheduledConfirmationDate?: IsoDate | null;
  readonly finalConfirmationDate?: IsoDate | null;
  readonly contractEndDate?: IsoDate | null;
  readonly noticePeriodDays?: number | null;
  readonly retirementDate?: IsoDate | null;
  readonly holidayCalendarId?: HolidayCalendarId | null;
  readonly workerType?: WorkerType | null;
};

type SeparateEmployeeData = {
  readonly employeeId: EmployeeId;
  readonly type: SeparationType;
  readonly effectiveDate: IsoDate;
  readonly reason?: string | null;
  readonly resignationLetterDate?: IsoDate | null;
  readonly relievingDate?: IsoDate | null;
  readonly reasonForLeaving?: string | null;
  readonly leaveEncashed?: boolean | null;
  readonly encashmentDate?: IsoDate | null;
  readonly heldOn?: IsoDate | null;
  readonly newWorkplace?: string | null;
  readonly feedback?: string | null;
  readonly initiatedByUserId?: UserId | null;
};

// Where a hire stands, for a caller deciding whether it can be undone (an
// unused hire) or must be kept and, if still active, made inactive.
export type HireStanding = {
  readonly employeeNumber: string;
  readonly fullName: string;
  readonly employmentStatus: EmploymentStatus;
  // The latest exit recorded for them; null while they have none.
  readonly exitType: SeparationType | null;
  // Why the hire can no longer be undone; empty while nothing holds it.
  readonly reasons: readonly string[];
};

// Owns employee writes. State changes that other modules care about are announced
// via the transactional outbox in the SAME transaction as the write (plan.md §5.2,
// §10) — so a committed change always has its event, and a rolled-back one never does.
@Injectable()
export class EmployeeService {
  constructor(
    @Inject(EMPLOYEE_REPOSITORY) private readonly employees: TenantScopedRepository<Employee>,
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly publisher: DomainEventPublisher,
    private readonly tenantContext: TenantContextService,
    private readonly audit: AuditService,
    private readonly removalGuards: RemovalGuards,
  ) {}

  // Undo a hire that never started, because its candidate was deleted. Every
  // module that could hold records for the person is asked first; one refusal
  // and nothing is removed. Then this module's own rows go, and employee.removed
  // tells the others to drop what the hire created for them automatically
  // (assignment, salary record, onboarding tasks). Joins the caller's
  // transaction, so a later failure there restores the employee too.
  // Read-only: what removeUnusedHire would find. Null when the employee is
  // already gone. Runs in the caller's transaction, so the answer matches what
  // a delete in the same transaction would see.
  async hireStanding(employeeId: EmployeeId, manager: EntityManager): Promise<HireStanding | null> {
    const organizationId = this.tenantContext.getOrganizationId();
    const employee = await manager.findOne(Employee, { where: { id: employeeId, organizationId } });
    if (!employee) return null;
    const latestExit = await manager.findOne(EmployeeSeparation, {
      where: { employeeId, organizationId },
      order: { createdAt: 'DESC' },
    });
    const reasons = await this.removalGuards.reasons('employee', employeeId, manager);
    return {
      employeeNumber: employee.employeeNumber,
      fullName: `${employee.firstName} ${employee.lastName}`.trim(),
      employmentStatus: employee.employmentStatus,
      exitType: latestExit?.type ?? null,
      reasons,
    };
  }

  async removeUnusedHire(
    employeeId: EmployeeId,
    reason: string,
    manager: EntityManager,
  ): Promise<{ readonly employeeNumber: string }> {
    const organizationId = this.tenantContext.getOrganizationId();
    const employee = await manager.findOne(Employee, {
      where: { id: employeeId, organizationId },
      lock: { mode: 'pessimistic_write' },
    });
    if (!employee) {
      throw new NotFoundError('Employee not found', { id: employeeId });
    }
    await this.removalGuards.assertRemovable('employee', employeeId, manager);

    const owned = [EmployeeEducation, EmployeeWorkHistory, EmployeePersonalDetails, EmployeeProfile];
    for (const entity of owned) {
      await manager.delete(entity, { employeeId, organizationId });
    }
    await manager.delete(Employee, { id: employeeId, organizationId });
    await this.publisher.publishWithin(manager, {
      name: 'employee.removed',
      payload: { employeeId, employeeNumber: employee.employeeNumber, reason },
    });
    await this.audit.record(
      {
        action: 'removeUnusedHire',
        resourceType: 'employee',
        resourceId: employeeId,
        before: { employeeNumber: employee.employeeNumber, hireDate: employee.hireDate },
        metadata: { reason },
      },
      manager,
    );
    return { employeeNumber: employee.employeeNumber };
  }

  // `manager` lets a caller that already owns a transaction (offer acceptance)
  // include the employee write in it; otherwise this opens its own.
  async create(input: CreateEmployeeData, manager?: EntityManager): Promise<Employee> {
    const organizationId = this.tenantContext.getOrganizationId();
    const run = async (transactionManager: EntityManager): Promise<Employee> => {
      const entity = transactionManager.create(Employee, {
        organizationId,
        employeeNumber: input.employeeNumber,
        firstName: input.firstName,
        middleName: input.middleName ?? null,
        lastName: input.lastName,
        salutation: input.salutation ?? null,
        workEmail: input.workEmail ?? null,
        roleTitle: input.roleTitle ?? null,
        dateOfBirth: input.dateOfBirth ?? null,
        probationEndDate: input.probationEndDate ?? null,
        hireDate: input.hireDate,
        scheduledConfirmationDate: input.scheduledConfirmationDate ?? null,
        finalConfirmationDate: input.finalConfirmationDate ?? null,
        contractEndDate: input.contractEndDate ?? null,
        noticePeriodDays: input.noticePeriodDays ?? null,
        retirementDate: input.retirementDate ?? null,
        holidayCalendarId: input.holidayCalendarId ?? null,
        terminationDate: null,
        employmentStatus: 'active',
        workerType: input.workerType ?? 'permanent',
      });
      const saved = await transactionManager.save(entity);
      await this.publisher.publishWithin(transactionManager, {
        name: 'employee.created',
        payload: { employeeId: toId<EmployeeId>(saved.id) },
      });
      return saved;
    };
    const employee = manager
      ? await run(manager)
      : await this.dataSource.transaction((transactionManager) => run(transactionManager));

    await this.audit.record(
      {
        action: 'create',
        resourceType: 'employee',
        resourceId: employee.id,
        after: {
          employeeNumber: employee.employeeNumber,
          employmentStatus: employee.employmentStatus,
        },
      },
      // Join the caller's transaction when one is supplied, so a rolled-back
      // hire does not leave an "employee created" audit behind.
      manager,
    );
    return employee;
  }

  async update(
    id: string,
    input: UpdateEmployeeData,
    updatedByUserId: UserId | null,
  ): Promise<Employee> {
    const organizationId = this.tenantContext.getOrganizationId();
    const employee = await this.dataSource.transaction(async (manager) => {
      const entity = await manager.findOne(Employee, { where: { id, organizationId } });
      if (!entity) {
        throw new NotFoundError('Employee not found', { id });
      }
      const changedFields: string[] = [];
      const apply = <K extends keyof UpdateEmployeeData>(key: K, target: keyof Employee): void => {
        if (input[key] !== undefined) {
          const next = (input[key] as unknown as string | null) ?? null;
          if ((entity as unknown as Record<string, unknown>)[target as string] !== next) {
            changedFields.push(String(target));
          }
          (entity as unknown as Record<string, unknown>)[target as string] = next;
        }
      };
      apply('firstName', 'firstName');
      apply('middleName', 'middleName');
      apply('lastName', 'lastName');
      apply('salutation', 'salutation');
      apply('workEmail', 'workEmail');
      apply('roleTitle', 'roleTitle');
      apply('dateOfBirth', 'dateOfBirth');
      apply('probationEndDate', 'probationEndDate');
      apply('hireDate', 'hireDate');
      apply('scheduledConfirmationDate', 'scheduledConfirmationDate');
      apply('finalConfirmationDate', 'finalConfirmationDate');
      apply('contractEndDate', 'contractEndDate');
      apply('noticePeriodDays', 'noticePeriodDays');
      apply('retirementDate', 'retirementDate');
      apply('holidayCalendarId', 'holidayCalendarId');
      if (input.workerType !== undefined) {
        const next = input.workerType ?? null;
        if (entity.workerType !== next) changedFields.push('workerType');
        if (next) entity.workerType = next;
      }
      const saved = await manager.save(entity);
      if (changedFields.length > 0) {
        await this.publisher.publishWithin(manager, {
          name: 'employee.updated',
          payload: {
            employeeId: toId<EmployeeId>(saved.id),
            changedFields,
          },
        });
      }
      return saved;
    });

    await this.audit.record({
      action: 'update',
      resourceType: 'employee',
      resourceId: employee.id,
      after: { changedFields: Object.keys(input).filter((k) => (input as Record<string, unknown>)[k] !== undefined), updatedByUserId },
    });
    return employee;
  }

  // The Employee ID printed on letters (e.g. TTR-045). Unique per workspace;
  // set by HR during onboarding when the generated number is a placeholder.
  async changeEmployeeNumber(
    id: string,
    employeeNumber: string,
    updatedByUserId: UserId | null,
  ): Promise<Employee> {
    const next = employeeNumber.trim();
    if (!/^[A-Za-z0-9][A-Za-z0-9-_/]{0,31}$/.test(next)) {
      throw new ValidationFailedError('Use up to 32 letters, digits, dashes or slashes for the Employee ID');
    }
    const organizationId = this.tenantContext.getOrganizationId();
    const employee = await this.dataSource.transaction(async (manager) => {
      const entity = await manager.findOne(Employee, { where: { id, organizationId } });
      if (!entity) {
        throw new NotFoundError('Employee not found', { id });
      }
      if (entity.employeeNumber === next) return entity;
      const taken = await manager.findOne(Employee, { where: { organizationId, employeeNumber: next } });
      if (taken) {
        throw new ConflictError(`Employee ID ${next} is already used in this workspace`);
      }
      const before = entity.employeeNumber;
      entity.employeeNumber = next;
      const saved = await manager.save(entity);
      await this.publisher.publishWithin(manager, {
        name: 'employee.updated',
        payload: { employeeId: toId<EmployeeId>(saved.id), changedFields: ['employeeNumber'] },
      });
      await this.audit.record(
        {
          action: 'changeEmployeeNumber',
          resourceType: 'employee',
          resourceId: saved.id,
          before: { employeeNumber: before },
          after: { employeeNumber: next, updatedByUserId },
        },
        manager,
      );
      return saved;
    });
    return employee;
  }

  async terminate(id: string, effectiveDate: IsoDate, reason: string): Promise<Employee> {
    return this.separate({
      employeeId: toId<EmployeeId>(id),
      type: 'termination',
      effectiveDate,
      reason,
      reasonForLeaving: reason,
    });
  }

  // Makes the employee inactive: status, exit record, offboarding tasks, and
  // employee.terminated (which turns off their login). Their records are kept.
  // `manager` joins a caller's transaction (deleting their candidate record).
  async separate(input: SeparateEmployeeData, callerManager?: EntityManager): Promise<Employee> {
    const organizationId = this.tenantContext.getOrganizationId();
    const run = async (manager: EntityManager) => {
      const entity = await manager.findOne(Employee, {
        where: { id: input.employeeId, organizationId },
        // Lock the row: two concurrent separations must not both pass the
        // status check and write duplicate separation rows/events.
        lock: { mode: 'pessimistic_write' },
      });
      if (!entity) {
        throw new NotFoundError('Employee not found', { id: input.employeeId });
      }
      if (entity.employmentStatus === 'terminated') {
        throw new ConflictError('This employee is already inactive.', { id: input.employeeId });
      }
      // Scheduled application does not exist yet (BACKLOG-1): applying a
      // future-dated separation now would disable login, close pay/benefits,
      // and settle on the spot. Reject until the date arrives.
      const today = todayIso();
      if (input.effectiveDate > today) {
        throw new ValidationFailedError('The last working day cannot be in the future. Make them inactive on or after that day.', {
          effectiveDate: input.effectiveDate,
          today,
        });
      }
      entity.employmentStatus = 'terminated';
      entity.terminationDate = input.effectiveDate;
      const saved = await manager.save(entity);
      await this.publisher.publishWithin(manager, {
        name: 'employee.terminated',
        payload: {
          employeeId: toId<EmployeeId>(saved.id),
          effectiveDate: input.effectiveDate,
          reason: input.reason ?? input.reasonForLeaving ?? input.type,
        },
      });

      const separation = manager.create(EmployeeSeparation, {
        organizationId,
        employeeId: input.employeeId,
        type: input.type,
        resignationLetterDate: input.resignationLetterDate ?? null,
        relievingDate: input.relievingDate ?? input.effectiveDate,
        reasonForLeaving: input.reasonForLeaving ?? input.reason ?? null,
        leaveEncashed: input.leaveEncashed ?? false,
        encashmentDate: input.encashmentDate ?? null,
        heldOn: input.heldOn ?? null,
        newWorkplace: input.newWorkplace ?? null,
        feedback: input.feedback ?? null,
        initiatedByUserId: input.initiatedByUserId ?? null,
      });
      const savedSeparation = await manager.save(separation);
      await this.publisher.publishWithin(manager, {
        name: 'employee.separationRecorded',
        payload: {
          employeeSeparationId: toId<EmployeeSeparationId>(savedSeparation.id),
          employeeId: input.employeeId,
          type: input.type,
        },
      });

      // Seed offboarding tasks mirroring onboarding definitions. Someone who
      // never started has nothing to hand back or hand over, so gets none.
      const OFFBOARDING_DEFINITIONS: readonly { taskKey: string; title: string }[] =
        input.type === 'didNotJoin'
          ? []
          : [
              { taskKey: 'clearance', title: 'Clearance checklist' },
              { taskKey: 'assetReturn', title: 'Asset return' },
              { taskKey: 'knowledgeTransfer', title: 'Knowledge transfer' },
              { taskKey: 'exitInterview', title: 'Exit interview' },
              { taskKey: 'finalSettlement', title: 'Final settlement' },
              { taskKey: 'deprovision', title: 'Account deprovisioning' },
            ];
      for (const definition of OFFBOARDING_DEFINITIONS) {
        const existing = await manager.findOne(EmployeeOffboardingTask, {
          where: {
            organizationId,
            employeeId: input.employeeId,
            taskKey: definition.taskKey as never,
          },
        });
        if (!existing) {
          const task = manager.create(EmployeeOffboardingTask, {
            organizationId,
            employeeId: input.employeeId,
            separationId: savedSeparation.id,
            taskKey: definition.taskKey as never,
            title: definition.title,
            status: 'notStarted',
          });
          await manager.save(task);
        }
      }

      await this.audit.record(
        {
          action: 'terminate',
          resourceType: 'employee',
          resourceId: saved.id,
          after: { employmentStatus: 'terminated', terminationDate: input.effectiveDate },
        },
        manager,
      );
      await this.audit.record(
        {
          action: 'separate',
          resourceType: 'employee_separation',
          resourceId: savedSeparation.id,
          after: { employeeId: input.employeeId, type: input.type },
        },
        manager,
      );
      return saved;
    };
    return callerManager ? run(callerManager) : this.dataSource.transaction(run);
  }

  async updateRoleTitle(
    id: EmployeeId,
    roleTitle: string | null,
    updatedByUserId: UserId,
    manager?: EntityManager,
  ): Promise<Employee> {
    const organizationId = this.tenantContext.getOrganizationId();
    const run = async (target: EntityManager): Promise<Employee> => {
      const entity = await target.findOne(Employee, { where: { id, organizationId } });
      if (!entity) {
        throw new NotFoundError('Employee not found', { id });
      }
      entity.roleTitle = roleTitle;
      const saved = await target.save(entity);
      await this.publisher.publishWithin(target, {
        name: 'employee.updated',
        payload: {
          employeeId: toId<EmployeeId>(saved.id),
          changedFields: ['roleTitle'],
        },
      });
      // Audited in the same transaction: a caller rollback must not leave an
      // audit row for an update that did not commit.
      await this.audit.record(
        {
          action: 'update',
          resourceType: 'employee',
          resourceId: saved.id,
          after: { roleTitle: saved.roleTitle, updatedByUserId },
        },
        target,
      );
      return saved;
    };
    return manager ? run(manager) : this.dataSource.transaction(run);
  }

  list(): Promise<Employee[]> {
    return this.employees.find();
  }

  async getById(id: string): Promise<Employee> {
    const employee = await this.employees.findById(id);
    if (!employee) {
      throw new NotFoundError('Employee not found', { id });
    }
    return employee;
  }
}
