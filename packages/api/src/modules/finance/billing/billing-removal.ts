import type { DomainEvent } from '@hrms/shared';
import { Injectable, Logger, type OnModuleInit } from '@nestjs/common';

import { EventBus } from '../../../core/events/event-bus.service';
import { IdempotencyService } from '../../../core/events/idempotency.service';
import { RemovalGuards } from '../../../core/events/removal-guards.service';

import { BillingGroupMember } from './entities/billing-group-member.entity';
import { InvoiceLine } from './entities/invoice-line.entity';
import { PayrollCostSnapshot } from './entities/payroll-cost-snapshot.entity';

const CONSUMER_NAME = 'billing.drop-removed-hire';

// Undoing an unused hire: someone already invoiced for keeps the employee; a
// billing group membership is only set-up, so it goes with them.
@Injectable()
export class BillingRemoval implements OnModuleInit {
  private readonly logger = new Logger(BillingRemoval.name);

  constructor(
    private readonly guards: RemovalGuards,
    private readonly eventBus: EventBus,
    private readonly idempotency: IdempotencyService,
  ) {}

  onModuleInit(): void {
    this.guards.registerEmployeeRows('billing.invoiced', [
      { entity: InvoiceLine, reason: 'They appear on an invoice.' },
      { entity: PayrollCostSnapshot, reason: 'Their payroll cost is recorded for billing.' },
    ]);
    this.eventBus.register('employee.removed', CONSUMER_NAME, (event) => this.handle(event));
  }

  private async handle(event: DomainEvent): Promise<void> {
    if (event.name !== 'employee.removed') return;
    const { employeeId } = event.payload;
    await this.idempotency.runOnce(CONSUMER_NAME, event, async (manager) => {
      const result = await manager.delete(BillingGroupMember, {
        employeeId,
        organizationId: event.tenantId,
      });
      if (result.affected) {
        this.logger.log(`Removed billing membership of removed employee ${employeeId}`);
      }
    });
  }
}
