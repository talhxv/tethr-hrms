import { Injectable, Logger } from '@nestjs/common';
import type { EntityManager, EntityTarget, FindOptionsWhere, ObjectLiteral } from 'typeorm';

import { ConflictError } from '../../common/errors';
import { TenantContextService } from '../tenancy/tenant-context.service';

// What a guard can be asked about. Only the employee can be removed today (an
// unused hire, undone when its candidate is deleted).
export type RemovableResource = 'employee';

// Returns why the record must stay, or null when this module holds nothing that
// stops the removal. Runs in the record's workspace, inside the removing
// transaction, so its reads see the same state the deletes will.
export type RemovalGuard = (resourceId: string, manager: EntityManager) => Promise<string | null>;

export type RowCheck = {
  readonly entity: EntityTarget<ObjectLiteral>;
  readonly where: FindOptionsWhere<ObjectLiteral>;
  readonly reason: string;
};

// A table whose rows for the employee keep them: anything there is a record of
// them working here (a check-in, a leave request, a payslip).
export type EmployeeRows = {
  readonly entity: EntityTarget<ObjectLiteral>;
  readonly reason: string;
};

// The usual guard body: the reason of the first check that finds a row.
export const firstReasonWithRows = async (
  manager: EntityManager,
  checks: readonly RowCheck[],
): Promise<string | null> => {
  for (const check of checks) {
    if ((await manager.count(check.entity, { where: check.where })) > 0) return check.reason;
  }
  return null;
};

// Removing a record other modules may hold data for needs every one of them to
// agree, without the remover reading their tables (non-negotiable #1). Each
// module registers a guard for its own tables at start-up, the way consumers
// register with the event bus; the remover asks them all before deleting.
@Injectable()
export class RemovalGuards {
  private readonly logger = new Logger(RemovalGuards.name);
  private readonly guards = new Map<RemovableResource, Map<string, RemovalGuard>>();

  constructor(private readonly tenantContext: TenantContextService) {}

  // Keyed by name, so re-registering replaces the guard instead of adding a copy.
  register(resource: RemovableResource, guardName: string, guard: RemovalGuard): void {
    const guards = this.guards.get(resource) ?? new Map<string, RemovalGuard>();
    guards.set(guardName, guard);
    this.guards.set(resource, guards);
    this.logger.debug(`Registered removal guard ${guardName} for ${resource}`);
  }

  // The common employee guard: refuse while any of these tables (each with
  // `employeeId` and `organizationId`) holds a row for them in this workspace.
  registerEmployeeRows(guardName: string, rows: readonly EmployeeRows[]): void {
    this.register('employee', guardName, (employeeId, manager) => {
      const where = { employeeId, organizationId: this.tenantContext.getOrganizationId() };
      return firstReasonWithRows(
        manager,
        rows.map((row) => ({ entity: row.entity, where, reason: row.reason })),
      );
    });
  }

  // Every reason any guard gives; empty when the record can go.
  async reasons(
    resource: RemovableResource,
    resourceId: string,
    manager: EntityManager,
  ): Promise<string[]> {
    const reasons: string[] = [];
    for (const guard of this.guards.get(resource)?.values() ?? []) {
      const reason = await guard(resourceId, manager);
      if (reason) reasons.push(reason);
    }
    return reasons;
  }

  async assertRemovable(
    resource: RemovableResource,
    resourceId: string,
    manager: EntityManager,
  ): Promise<void> {
    const reasons = await this.reasons(resource, resourceId, manager);
    if (reasons.length > 0) {
      throw new ConflictError(reasons.join(' '), { resource, resourceId, reasons });
    }
  }
}
