import { Injectable, type OnModuleInit } from '@nestjs/common';

import { RemovalGuards } from '../../core/events/removal-guards.service';

import { EmployeeFeedback } from './entities/employee-feedback.entity';

// Feedback they sent is a record of them working here: keep the employee.
@Injectable()
export class EngagementRemovalGuard implements OnModuleInit {
  constructor(private readonly guards: RemovalGuards) {}

  onModuleInit(): void {
    this.guards.registerEmployeeRows('engagement.feedback', [
      { entity: EmployeeFeedback, reason: 'They have sent feedback.' },
    ]);
  }
}
