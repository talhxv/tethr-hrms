import { Injectable, type OnModuleInit } from '@nestjs/common';
import type { EntityManager } from 'typeorm';

import { RemovalGuards, firstReasonWithRows } from '../../core/events/removal-guards.service';
import { TenantContextService } from '../../core/tenancy/tenant-context.service';

import { EmployeeExitInterview } from './entities/employee-exit-interview.entity';
import { EmployeeOffboardingTask } from './entities/employee-offboarding-task.entity';
import { EmployeeSeparation } from './entities/employee-separation.entity';
import { Employee } from './entities/employee.entity';

// An employee who has been separated or offboarded worked here: that is history
// to keep, never an unused hire to undo.
@Injectable()
export class EmployeeRemovalGuard implements OnModuleInit {
  constructor(
    private readonly guards: RemovalGuards,
    private readonly tenantContext: TenantContextService,
  ) {}

  onModuleInit(): void {
    this.guards.register('employee', 'employee.separation', (employeeId, manager) =>
      this.check(employeeId, manager),
    );
  }

  private async check(employeeId: string, manager: EntityManager): Promise<string | null> {
    const organizationId = this.tenantContext.getOrganizationId();
    const employee = await manager.findOne(Employee, { where: { id: employeeId, organizationId } });
    if (employee && employee.employmentStatus !== 'active') {
      return 'They are no longer an active employee.';
    }
    const where = { employeeId, organizationId };
    return firstReasonWithRows(manager, [
      { entity: EmployeeSeparation, where, reason: 'A separation is recorded for them.' },
      { entity: EmployeeOffboardingTask, where, reason: 'They have offboarding tasks.' },
      { entity: EmployeeExitInterview, where, reason: 'An exit interview is recorded for them.' },
    ]);
  }
}
