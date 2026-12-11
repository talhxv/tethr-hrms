import type { DomainEvent } from '@hrms/shared';
import { Injectable, Logger, type OnModuleInit } from '@nestjs/common';

import { EventBus } from '../../../core/events/event-bus.service';
import { IdempotencyService } from '../../../core/events/idempotency.service';
import { RemovalGuards } from '../../../core/events/removal-guards.service';

import { BonusAward } from './entities/bonus-award.entity';
import { EmployeeTaxProfile } from './entities/employee-tax-profile.entity';
import { PayAdjustment } from './entities/pay-adjustment.entity';
import { SalaryRevision } from './entities/salary-revision.entity';

const CONSUMER_NAME = 'compensation.drop-removed-hire';

// Undoing an unused hire: a bonus or pay adjustment someone entered keeps the
// employee; the salary record the offer created (and a tax profile) go with them.
@Injectable()
export class CompensationRemoval implements OnModuleInit {
  private readonly logger = new Logger(CompensationRemoval.name);

  constructor(
    private readonly guards: RemovalGuards,
    private readonly eventBus: EventBus,
    private readonly idempotency: IdempotencyService,
  ) {}

  onModuleInit(): void {
    this.guards.registerEmployeeRows('compensation.awards', [
      { entity: BonusAward, reason: 'A bonus is recorded for them.' },
      { entity: PayAdjustment, reason: 'A pay adjustment is recorded for them.' },
    ]);
    this.eventBus.register('employee.removed', CONSUMER_NAME, (event) => this.handle(event));
  }

  private async handle(event: DomainEvent): Promise<void> {
    if (event.name !== 'employee.removed') return;
    const { employeeId } = event.payload;
    const where = { employeeId, organizationId: event.tenantId };
    await this.idempotency.runOnce(CONSUMER_NAME, event, async (manager) => {
      const revisions = await manager.delete(SalaryRevision, where);
      await manager.delete(EmployeeTaxProfile, where);
      this.logger.log(
        `Removed ${revisions.affected ?? 0} salary record(s) of removed employee ${employeeId}`,
      );
    });
  }
}
