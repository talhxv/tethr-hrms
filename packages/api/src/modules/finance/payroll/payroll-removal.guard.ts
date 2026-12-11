import { Injectable, type OnModuleInit } from '@nestjs/common';

import { RemovalGuards } from '../../../core/events/removal-guards.service';

import { FinalSettlement } from './entities/final-settlement.entity';
import { PayrollRunLine } from './entities/payroll-run-line.entity';
import { Payslip } from './entities/payslip.entity';

// Pay is a financial record: anyone who appears in a payroll run, has a
// payslip or a final settlement was paid (or about to be), so is never undone.
@Injectable()
export class PayrollRemovalGuard implements OnModuleInit {
  constructor(private readonly guards: RemovalGuards) {}

  onModuleInit(): void {
    this.guards.registerEmployeeRows('payroll.paid', [
      { entity: Payslip, reason: 'They have a payslip.' },
      { entity: PayrollRunLine, reason: 'They are in a payroll run.' },
      { entity: FinalSettlement, reason: 'A final settlement is recorded for them.' },
    ]);
  }
}
