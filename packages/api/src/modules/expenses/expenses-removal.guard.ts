import { Injectable, type OnModuleInit } from '@nestjs/common';

import { RemovalGuards } from '../../core/events/removal-guards.service';

import { ExpenseClaim } from './entities/expense-claim.entity';

// An expense claim is a record of them working here: keep the employee.
@Injectable()
export class ExpensesRemovalGuard implements OnModuleInit {
  constructor(private readonly guards: RemovalGuards) {}

  onModuleInit(): void {
    this.guards.registerEmployeeRows('expenses.claimed', [
      { entity: ExpenseClaim, reason: 'They have an expense claim.' },
    ]);
  }
}
