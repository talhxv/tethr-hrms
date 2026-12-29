import { toId, type EmployeeId, type LeaveTypeId } from '@hrms/shared';

import type { EmployeeLeaveEntitlementService } from './employee-leave-entitlement.service';
import type { LeaveBalance } from './entities/leave-balance.entity';
import type { LeaveType } from './entities/leave-type.entity';
import { LeaveBalanceSummaryService } from './leave-balance-summary.service';
import type { LeaveBalanceService } from './leave-balance.service';
import type { LeaveTypeService } from './leave-type.service';

const ALEX = toId<EmployeeId>('00000000-0000-4000-8000-0000000000a1');
const JORDAN = toId<EmployeeId>('00000000-0000-4000-8000-0000000000a2');
const ANNUAL = toId<LeaveTypeId>('00000000-0000-4000-8000-0000000000b1');
const UNPAID = toId<LeaveTypeId>('00000000-0000-4000-8000-0000000000b2');

const leaveType = (id: LeaveTypeId, name: string, allowance: number): LeaveType =>
  ({ id, name, defaultAnnualEntitlement: allowance }) as unknown as LeaveType;

const balance = (
  employeeId: EmployeeId,
  periodYear: number,
  values: { entitled: number; used: number; pending: number },
): LeaveBalance =>
  ({
    employeeId,
    leaveTypeId: ANNUAL,
    periodYear,
    entitledDays: String(values.entitled),
    usedDays: String(values.used),
    pendingDays: String(values.pending),
  }) as unknown as LeaveBalance;

const buildService = (options: {
  thisYear?: LeaveBalance[];
  laterYears?: LeaveBalance[];
  entitlement?: (employeeId: EmployeeId, leaveTypeId: LeaveTypeId, fallback: number) => number;
}) => {
  const balances = {
    listForEmployees: jest.fn().mockResolvedValue(options.thisYear ?? []),
    listForEmployeesAfterYear: jest.fn().mockResolvedValue(options.laterYears ?? []),
  };
  const leaveTypes = {
    list: jest.fn().mockResolvedValue([leaveType(ANNUAL, 'Annual leave', 10), leaveType(UNPAID, 'Unpaid leave', 0)]),
  };
  const entitlements = {
    resolveEntitlement: jest.fn(async (employeeId: EmployeeId, leaveTypeId: LeaveTypeId, fallback: number) =>
      options.entitlement ? options.entitlement(employeeId, leaveTypeId, fallback) : fallback,
    ),
  };
  return {
    service: new LeaveBalanceSummaryService(
      balances as unknown as LeaveBalanceService,
      leaveTypes as unknown as LeaveTypeService,
      entitlements as unknown as EmployeeLeaveEntitlementService,
    ),
    balances,
  };
};

describe('LeaveBalanceSummaryService', () => {
  it('uses the stored balance, and the allowance for someone who never applied', async () => {
    const { service } = buildService({
      thisYear: [balance(ALEX, 2026, { entitled: 10, used: 3, pending: 1 })],
      // Jordan has a personal annual allowance; unpaid leave stays at 0.
      entitlement: (employeeId, leaveTypeId, fallback) =>
        employeeId === JORDAN && leaveTypeId === ANNUAL ? 12 : fallback,
    });

    const summaries = await service.forEmployees([ALEX, JORDAN], 2026);

    expect(summaries).toEqual([
      expect.objectContaining({ employeeId: ALEX, leaveTypeName: 'Annual leave', usedDays: 3, pendingDays: 1, availableDays: 6 }),
      expect.objectContaining({ employeeId: JORDAN, leaveTypeName: 'Annual leave', entitledDays: 12, usedDays: 0, availableDays: 12 }),
    ]);
  });

  it('leaves out a type with no allowance and no history', async () => {
    const { service } = buildService({});

    const summaries = await service.forEmployees([ALEX], 2026);

    expect(summaries.map((summary) => summary.leaveTypeName)).toEqual(['Annual leave']);
  });

  it('shows a later year only where leave is already booked in it', async () => {
    const { service, balances } = buildService({
      laterYears: [
        balance(ALEX, 2027, { entitled: 10, used: 2, pending: 0 }),
        balance(JORDAN, 2027, { entitled: 10, used: 0, pending: 0 }),
      ],
    });

    const summaries = await service.bookedAfter([ALEX, JORDAN], 2026);

    expect(balances.listForEmployeesAfterYear).toHaveBeenCalledWith([ALEX, JORDAN], 2026);
    expect(summaries).toEqual([
      expect.objectContaining({ employeeId: ALEX, periodYear: 2027, usedDays: 2, availableDays: 8 }),
    ]);
  });
});
