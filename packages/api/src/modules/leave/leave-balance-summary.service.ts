import { toId, type EmployeeId, type IsoDate, type LeaveTypeId } from '@hrms/shared';
import { Injectable } from '@nestjs/common';

import { EmployeeLeaveEntitlementService } from './employee-leave-entitlement.service';
import { LeaveBalanceService } from './leave-balance.service';
import { LeaveTypeService } from './leave-type.service';

export type LeaveBalanceSummary = {
  readonly employeeId: EmployeeId;
  readonly leaveTypeId: LeaveTypeId;
  readonly leaveTypeName: string;
  readonly periodYear: number;
  readonly entitledDays: number;
  readonly usedDays: number;
  readonly pendingDays: number;
  readonly availableDays: number;
};

// The date a year's allowance is read at: today for the current year, the
// last day for a past year, the first day for a future one.
const allowanceDateFor = (periodYear: number): IsoDate => {
  const today = new Date().toISOString().slice(0, 10) as IsoDate;
  const currentYear = Number(today.slice(0, 4));
  if (periodYear === currentYear) return today;
  return (periodYear < currentYear ? `${periodYear}-12-31` : `${periodYear}-01-01`) as IsoDate;
};

const round = (value: number): number => Math.round(value * 100) / 100;

// How much leave each person has for a year, per leave type. A stored balance
// is used when there is one; someone who has never applied for a type still
// shows their allowance, with nothing used. A type with no allowance and no
// history (unpaid leave, usually) is left out rather than shown as "0 left".
@Injectable()
export class LeaveBalanceSummaryService {
  constructor(
    private readonly balances: LeaveBalanceService,
    private readonly leaveTypes: LeaveTypeService,
    private readonly entitlements: EmployeeLeaveEntitlementService,
  ) {}

  async forEmployees(
    employeeIds: readonly EmployeeId[],
    periodYear: number,
  ): Promise<LeaveBalanceSummary[]> {
    if (employeeIds.length === 0) return [];
    const [types, stored] = await Promise.all([
      this.leaveTypes.list(),
      this.balances.listForEmployees(employeeIds, periodYear),
    ]);
    const storedByKey = new Map(
      stored.map((balance) => [`${balance.employeeId}:${balance.leaveTypeId}`, balance]),
    );
    const allowanceDate = allowanceDateFor(periodYear);
    const summaries: LeaveBalanceSummary[] = [];
    for (const employeeId of employeeIds) {
      for (const leaveType of types) {
        const balance = storedByKey.get(`${employeeId}:${leaveType.id}`);
        const entitledDays = balance
          ? Number(balance.entitledDays)
          : await this.entitlements.resolveEntitlement(
              employeeId,
              toId<LeaveTypeId>(leaveType.id),
              Number(leaveType.defaultAnnualEntitlement),
              allowanceDate,
            );
        if (!balance && entitledDays <= 0) continue;
        const usedDays = balance ? Number(balance.usedDays) : 0;
        const pendingDays = balance ? Number(balance.pendingDays) : 0;
        summaries.push({
          employeeId,
          leaveTypeId: toId<LeaveTypeId>(leaveType.id),
          leaveTypeName: leaveType.name,
          periodYear,
          entitledDays: round(entitledDays),
          usedDays: round(usedDays),
          pendingDays: round(pendingDays),
          availableDays: round(entitledDays - usedDays - pendingDays),
        });
      }
    }
    return summaries;
  }

  // Leave already booked in a later year (January leave booked in December),
  // so a view of this year does not hide it. Only years with something used
  // or pending show up.
  async bookedAfter(
    employeeIds: readonly EmployeeId[],
    periodYear: number,
  ): Promise<LeaveBalanceSummary[]> {
    if (employeeIds.length === 0) return [];
    const [types, stored] = await Promise.all([
      this.leaveTypes.list(),
      this.balances.listForEmployeesAfterYear(employeeIds, periodYear),
    ]);
    const typeNames = new Map(types.map((leaveType) => [leaveType.id, leaveType.name]));
    return stored
      .filter((balance) => Number(balance.usedDays) + Number(balance.pendingDays) > 0)
      .map((balance) => {
        const entitledDays = Number(balance.entitledDays);
        const usedDays = Number(balance.usedDays);
        const pendingDays = Number(balance.pendingDays);
        return {
          employeeId: balance.employeeId,
          leaveTypeId: balance.leaveTypeId,
          leaveTypeName: typeNames.get(balance.leaveTypeId) ?? 'Leave',
          periodYear: balance.periodYear,
          entitledDays: round(entitledDays),
          usedDays: round(usedDays),
          pendingDays: round(pendingDays),
          availableDays: round(entitledDays - usedDays - pendingDays),
        };
      });
  }
}
