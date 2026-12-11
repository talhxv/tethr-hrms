import { Injectable, type OnModuleInit } from '@nestjs/common';

import { RemovalGuards } from '../../core/events/removal-guards.service';

import { BenefitEnrollment } from './entities/benefit-enrollment.entity';

// A benefit enrollment is a record of them working here: keep the employee.
@Injectable()
export class BenefitsRemovalGuard implements OnModuleInit {
  constructor(private readonly guards: RemovalGuards) {}

  onModuleInit(): void {
    this.guards.registerEmployeeRows('benefits.enrolled', [
      { entity: BenefitEnrollment, reason: 'They are enrolled in a benefit.' },
    ]);
  }
}
