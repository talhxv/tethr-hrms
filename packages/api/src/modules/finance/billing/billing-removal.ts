import type { DomainEvent } from '@hrms/shared';
import { Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import type { EntityManager } from 'typeorm';

import { EventBus } from '../../../core/events/event-bus.service';
import { IdempotencyService } from '../../../core/events/idempotency.service';
import { RemovalGuards } from '../../../core/events/removal-guards.service';
import { TenantContextService } from '../../../core/tenancy/tenant-context.service';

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
    private readonly tenantContext: TenantContextService,
  ) {}

  onModuleInit(): void {
    this.guards.registerEmployeeRows('billing.invoiced', [
      { entity: InvoiceLine, reason: 'They appear on an invoice.' },
    ]);
    // A cost snapshot has no employeeId column: it lists employees inside its
    // employeeCosts JSON array, so it needs its own check.
    this.guards.register('employee', 'billing.cost-recorded', (employeeId, manager) =>
      this.costRecordedFor(employeeId, manager),
    );
    this.eventBus.register('employee.removed', CONSUMER_NAME, (event) => this.handle(event));
  }

  private async costRecordedFor(
    employeeId: string,
    manager: EntityManager,
  ): Promise<string | null> {
    const snapshots = await manager
      .createQueryBuilder(PayrollCostSnapshot, 'snapshot')
      .where('snapshot.organizationId = :organizationId', {
        organizationId: this.tenantContext.getOrganizationId(),
      })
      .andWhere('snapshot.employeeCosts @> CAST(:match AS jsonb)', {
        match: JSON.stringify([{ employeeId }]),
      })
      .getCount();
    return snapshots > 0 ? 'Their payroll cost is recorded for billing.' : null;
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
