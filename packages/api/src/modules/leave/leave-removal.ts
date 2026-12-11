import type { DomainEvent } from '@hrms/shared';
import { Injectable, Logger, type OnModuleInit } from '@nestjs/common';

import { EventBus } from '../../core/events/event-bus.service';
import { IdempotencyService } from '../../core/events/idempotency.service';
import { RemovalGuards } from '../../core/events/removal-guards.service';

import { EmployeeLeaveEntitlement } from './entities/employee-leave-entitlement.entity';
import { LeaveBalance } from './entities/leave-balance.entity';
import { LeaveRequest } from './entities/leave-request.entity';

const CONSUMER_NAME = 'leave.drop-removed-hire';

// Undoing an unused hire: a leave request keeps the employee; entitlements and
// balances are only set-up, so they go with them.
@Injectable()
export class LeaveRemoval implements OnModuleInit {
  private readonly logger = new Logger(LeaveRemoval.name);

  constructor(
    private readonly guards: RemovalGuards,
    private readonly eventBus: EventBus,
    private readonly idempotency: IdempotencyService,
  ) {}

  onModuleInit(): void {
    this.guards.registerEmployeeRows('leave.requested', [
      { entity: LeaveRequest, reason: 'They have a leave request.' },
    ]);
    this.eventBus.register('employee.removed', CONSUMER_NAME, (event) => this.handle(event));
  }

  private async handle(event: DomainEvent): Promise<void> {
    if (event.name !== 'employee.removed') return;
    const { employeeId } = event.payload;
    const where = { employeeId, organizationId: event.tenantId };
    await this.idempotency.runOnce(CONSUMER_NAME, event, async (manager) => {
      const entitlements = await manager.delete(EmployeeLeaveEntitlement, where);
      const balances = await manager.delete(LeaveBalance, where);
      const removed = (entitlements.affected ?? 0) + (balances.affected ?? 0);
      if (removed > 0) {
        this.logger.log(`Removed ${removed} leave set-up row(s) of removed employee ${employeeId}`);
      }
    });
  }
}
