import type { DomainEvent } from '@hrms/shared';
import { Injectable, Logger, type OnModuleInit } from '@nestjs/common';

import { EventBus } from '../../core/events/event-bus.service';
import { IdempotencyService } from '../../core/events/idempotency.service';
import { RemovalGuards } from '../../core/events/removal-guards.service';

import { BankDetailChangeRequest } from './entities/bank-detail-change-request.entity';
import { EmployeeAssessment } from './entities/employee-assessment.entity';
import { EmployeeDocumentLink } from './entities/employee-document-link.entity';
import { EmployeeHrRecord } from './entities/employee-hr-record.entity';
import { EmployeeOnboardingTask } from './entities/employee-onboarding-task.entity';

const CONSUMER_NAME = 'employee-records.drop-removed-hire';

// Undoing an unused hire: records HR wrote about the person keep the employee;
// the onboarding checklist the hire seeded by itself goes with them.
@Injectable()
export class EmployeeRecordsRemoval implements OnModuleInit {
  private readonly logger = new Logger(EmployeeRecordsRemoval.name);

  constructor(
    private readonly guards: RemovalGuards,
    private readonly eventBus: EventBus,
    private readonly idempotency: IdempotencyService,
  ) {}

  onModuleInit(): void {
    this.guards.registerEmployeeRows('employee-records.hr-records', [
      { entity: EmployeeHrRecord, reason: 'HR records are filed for them.' },
      { entity: EmployeeDocumentLink, reason: 'Documents are attached to their profile.' },
      { entity: EmployeeAssessment, reason: 'An assessment is recorded for them.' },
      { entity: BankDetailChangeRequest, reason: 'They have a bank detail change request.' },
    ]);
    this.eventBus.register('employee.removed', CONSUMER_NAME, (event) => this.handle(event));
  }

  private async handle(event: DomainEvent): Promise<void> {
    if (event.name !== 'employee.removed') return;
    const { employeeId } = event.payload;
    await this.idempotency.runOnce(CONSUMER_NAME, event, async (manager) => {
      const result = await manager.delete(EmployeeOnboardingTask, {
        employeeId,
        organizationId: event.tenantId,
      });
      this.logger.log(
        `Removed ${result.affected ?? 0} onboarding task(s) of removed employee ${employeeId}`,
      );
    });
  }
}
