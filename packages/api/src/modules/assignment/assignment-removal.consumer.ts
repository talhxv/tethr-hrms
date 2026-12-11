import type { DomainEvent } from '@hrms/shared';
import { Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { IsNull } from 'typeorm';

import { EventBus } from '../../core/events/event-bus.service';
import { IdempotencyService } from '../../core/events/idempotency.service';
import { TenantContextService } from '../../core/tenancy/tenant-context.service';
import { PositionService } from '../position/position.service';

import { Assignment } from './entities/assignment.entity';

const CONSUMER_NAME = 'assignment.drop-removed-hire';

// An undone hire never held its seat: its assignment goes, and a position it
// had filled opens again unless someone else still holds it.
@Injectable()
export class AssignmentRemovalConsumer implements OnModuleInit {
  private readonly logger = new Logger(AssignmentRemovalConsumer.name);

  constructor(
    private readonly eventBus: EventBus,
    private readonly idempotency: IdempotencyService,
    private readonly positions: PositionService,
    private readonly tenantContext: TenantContextService,
  ) {}

  onModuleInit(): void {
    this.eventBus.register('employee.removed', CONSUMER_NAME, (event) => this.handle(event));
  }

  private async handle(event: DomainEvent): Promise<void> {
    if (event.name !== 'employee.removed') return;
    const { employeeId } = event.payload;
    const organizationId = event.tenantId;
    await this.idempotency.runOnce(CONSUMER_NAME, event, (manager) =>
      this.tenantContext.run({ organizationId, userId: null }, async () => {
        const held = await manager.find(Assignment, { where: { employeeId, organizationId } });
        if (held.length === 0) return;
        await manager.delete(Assignment, { employeeId, organizationId });
        for (const positionId of new Set(held.map((assignment) => assignment.positionId))) {
          const stillHeld = await manager.count(Assignment, {
            where: { positionId, organizationId, validTo: IsNull() },
          });
          if (stillHeld > 0) continue;
          const position = await this.positions.getById(positionId, manager);
          if (position.status === 'filled') {
            await this.positions.setStatus(positionId, 'open', manager);
          }
        }
        this.logger.log(`Removed ${held.length} assignment(s) of removed employee ${employeeId}`);
      }),
    );
  }
}
