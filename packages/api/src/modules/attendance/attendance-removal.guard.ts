import { Injectable, type OnModuleInit } from '@nestjs/common';

import { RemovalGuards } from '../../core/events/removal-guards.service';

import { ClockEvent } from './entities/clock-event.entity';
import { TimeEntry } from './entities/time-entry.entity';
import { Timesheet } from './entities/timesheet.entity';

// Someone who has checked in, logged time or has a timesheet has worked here,
// so their hire is never undone.
@Injectable()
export class AttendanceRemovalGuard implements OnModuleInit {
  constructor(private readonly guards: RemovalGuards) {}

  onModuleInit(): void {
    this.guards.registerEmployeeRows('attendance.worked', [
      { entity: ClockEvent, reason: 'They have check-ins.' },
      { entity: TimeEntry, reason: 'They have time entries.' },
      { entity: Timesheet, reason: 'They have a timesheet.' },
    ]);
  }
}
