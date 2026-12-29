import {
  toId,
  type EmployeeId,
  type HolidayCalendarId,
  type IsoDate,
  type LeaveTypeId,
  type UserId,
} from '@hrms/shared';
import { UseGuards } from '@nestjs/common';
import { Args, ID, Mutation, Query, Resolver } from '@nestjs/graphql';

import { NotFoundError } from '../../common/errors';
import { AuthService } from '../../core/auth/auth.service';
import { PERMISSIONS } from '../../core/authz/permissions';
import { PermissionsGuard } from '../../core/authz/permissions.guard';
import { RequirePermissions } from '../../core/authz/require-permissions.decorator';
import { AssignmentService } from '../assignment/assignment.service';
import { EmployeeDirectoryService } from '../employee/employee-directory.service';
import { EmployeeService } from '../employee/employee.service';

import { CreateLeaveTypeInput } from './dto/create-leave-type.input';
import { DecideLeaveRequestInput } from './dto/decide-leave-request.input';
import { EmployeeLeaveEntitlementView } from './dto/employee-leave-entitlement.output';
import { HolidayView } from './dto/holiday.output';
import { LeaveBalanceView } from './dto/leave-balance.output';
import { LeaveRequestView } from './dto/leave-request.output';
import { LeaveTypeView } from './dto/leave-type.output';
import { ReviewLeaveRequestInput } from './dto/review-leave-request.input';
import { SubmitLeaveRequestInput } from './dto/submit-leave-request.input';
import { SubmitMyLeaveRequestInput } from './dto/submit-my-leave-request.input';
import { TeamLeaveBalanceView } from './dto/team-leave-balance.output';
import { UpsertLeaveEntitlementInput } from './dto/upsert-leave-entitlement.input';
import { EmployeeLeaveEntitlementService } from './employee-leave-entitlement.service';
import { Holiday } from './entities/holiday.entity';
import { LeaveBalance } from './entities/leave-balance.entity';
import { LeaveRequest } from './entities/leave-request.entity';
import { LeaveType, type LeaveUnit } from './entities/leave-type.entity';
import { HolidayService } from './holiday.service';
import { LeaveBalanceSummaryService } from './leave-balance-summary.service';
import { LeaveBalanceService } from './leave-balance.service';
import { LeaveRequestService, type LeaveDecider } from './leave-request.service';
import { LeaveTypeService } from './leave-type.service';

const toLeaveTypeView = (leaveType: LeaveType): LeaveTypeView => ({
  id: leaveType.id,
  name: leaveType.name,
  code: leaveType.code,
  unit: leaveType.unit,
  paid: leaveType.paid,
  requiresApproval: leaveType.requiresApproval,
  defaultAnnualEntitlement: Number(leaveType.defaultAnnualEntitlement),
});

// Names and sign-in facts for a batch of requests, read once per batch.
type LeaveViewContext = {
  readonly namesByEmployeeId: ReadonlyMap<string, string>;
  readonly employeeIdsWithLogin: ReadonlySet<string>;
  readonly deciderNamesByUserId: ReadonlyMap<string, string>;
};

const awaitingFor = (request: LeaveRequest, context: LeaveViewContext): 'manager' | 'hr' | null => {
  if (request.status !== 'pending') return null;
  return request.approverEmployeeId && context.employeeIdsWithLogin.has(request.approverEmployeeId)
    ? 'manager'
    : 'hr';
};

const todayIsoDate = (): IsoDate => new Date().toISOString().slice(0, 10) as IsoDate;

const toLeaveRequestView = (request: LeaveRequest, context: LeaveViewContext): LeaveRequestView => ({
  id: request.id,
  employeeId: request.employeeId,
  leaveTypeId: request.leaveTypeId,
  startDate: request.startDate,
  endDate: request.endDate,
  dayCount: Number(request.dayCount),
  status: request.status,
  reason: request.reason,
  submittedAt: request.createdAt.toISOString(),
  decidedAt: request.status === 'pending' ? null : request.updatedAt.toISOString(),
  decidedByUserId: request.decidedByUserId,
  decisionNote: request.decisionNote,
  employeeName: context.namesByEmployeeId.get(request.employeeId) ?? null,
  approverEmployeeId: request.approverEmployeeId,
  approverName: request.approverEmployeeId
    ? (context.namesByEmployeeId.get(request.approverEmployeeId) ?? null)
    : null,
  awaiting: awaitingFor(request, context),
  decidedAs: request.decidedAs,
  decidedByName: request.decidedByUserId
    ? (context.deciderNamesByUserId.get(request.decidedByUserId) ?? null)
    : null,
});

const toLeaveBalanceView = (balance: LeaveBalance): LeaveBalanceView => ({
  id: balance.id,
  leaveTypeId: balance.leaveTypeId,
  periodYear: balance.periodYear,
  entitledDays: Number(balance.entitledDays),
  usedDays: Number(balance.usedDays),
  pendingDays: Number(balance.pendingDays),
  availableDays:
    Number(balance.entitledDays) - Number(balance.usedDays) - Number(balance.pendingDays),
});

const toHolidayView = (holiday: Holiday): HolidayView => ({
  id: holiday.id,
  date: holiday.date,
  name: holiday.name,
});

const toEntitlementView = (entitlement: { id: string; employeeId: string; leaveTypeId: string; annualEntitlement: string; validFrom: string; validTo: string | null }): EmployeeLeaveEntitlementView => ({
  id: entitlement.id,
  employeeId: entitlement.employeeId,
  leaveTypeId: entitlement.leaveTypeId,
  annualEntitlement: Number(entitlement.annualEntitlement),
  validFrom: entitlement.validFrom,
  validTo: entitlement.validTo,
});

@Resolver(() => LeaveRequestView)
export class LeaveResolver {
  constructor(
    private readonly leaveTypeService: LeaveTypeService,
    private readonly leaveRequestService: LeaveRequestService,
    private readonly leaveBalanceService: LeaveBalanceService,
    private readonly holidayService: HolidayService,
    private readonly entitlementService: EmployeeLeaveEntitlementService,
    private readonly authService: AuthService,
    private readonly employeeService: EmployeeService,
    private readonly employeeDirectory: EmployeeDirectoryService,
    private readonly assignmentService: AssignmentService,
    private readonly balanceSummaries: LeaveBalanceSummaryService,
  ) {}

  // Every leave view goes through here, so names and "who is it with" are read
  // in a few batched queries instead of one per request.
  private async toViews(requests: readonly LeaveRequest[]): Promise<LeaveRequestView[]> {
    if (requests.length === 0) return [];
    const approverIds = [
      ...new Set(
        requests.flatMap((request) =>
          request.status === 'pending' && request.approverEmployeeId ? [request.approverEmployeeId] : [],
        ),
      ),
    ];
    const deciderIds = [
      ...new Set(requests.flatMap((request) => (request.decidedByUserId ? [request.decidedByUserId] : []))),
    ];
    const [approverLogins, deciders] = await Promise.all([
      this.authService.usersForEmployees(approverIds),
      this.authService.usersByIds(deciderIds),
    ]);
    const employeeIds = [
      ...new Set([
        ...requests.map((request) => request.employeeId),
        ...requests.flatMap((request) => (request.approverEmployeeId ? [request.approverEmployeeId] : [])),
        ...deciders.flatMap((decider) => (decider.employeeId ? [decider.employeeId] : [])),
      ]),
    ];
    const employees = await this.employeeDirectory.getByIds(employeeIds);
    const namesByEmployeeId = new Map(
      employees.map((employee) => [employee.id, `${employee.firstName} ${employee.lastName}`]),
    );
    const deciderNamesByUserId = new Map(
      deciders.map((decider) => [
        decider.id,
        (decider.employeeId ? namesByEmployeeId.get(decider.employeeId) : undefined) ?? decider.email,
      ]),
    );
    const context: LeaveViewContext = {
      namesByEmployeeId,
      employeeIdsWithLogin: new Set(approverLogins.flatMap((login) => (login.employeeId ? [login.employeeId] : []))),
      deciderNamesByUserId,
    };
    return requests.map((request) => toLeaveRequestView(request, context));
  }

  private async toView(request: LeaveRequest): Promise<LeaveRequestView> {
    const [view] = await this.toViews([request]);
    return view;
  }

  // The signed-in person as a decider. HR's own routes may step in on any
  // request; a manager's routes only decide what was routed to them.
  private async currentDecider(mayOverride: boolean): Promise<LeaveDecider> {
    const user = await this.authService.getCurrentUser();
    return { userId: toId<UserId>(user.id), employeeId: user.employeeId, mayOverride };
  }

  // ---- A manager's own team ----

  @Query(() => [LeaveRequestView])
  @UseGuards(PermissionsGuard)
  @RequirePermissions(PERMISSIONS.leaveReportsManage)
  async leaveApprovalsForMe(): Promise<LeaveRequestView[]> {
    const user = await this.authService.getCurrentUser();
    if (!user.employeeId) return [];
    return this.toViews(await this.leaveRequestService.listPendingForApprover(user.employeeId));
  }

  @Query(() => [TeamLeaveBalanceView])
  @UseGuards(PermissionsGuard)
  @RequirePermissions(PERMISSIONS.leaveReportsManage)
  async myTeamLeaveBalances(): Promise<TeamLeaveBalanceView[]> {
    const user = await this.authService.getCurrentUser();
    if (!user.employeeId) return [];
    const today = todayIsoDate();
    const reportIds = await this.assignmentService.directReportIds(user.employeeId, today);
    if (reportIds.length === 0) return [];
    const currentYear = Number(today.slice(0, 4));
    const [thisYear, laterYears, employees] = await Promise.all([
      this.balanceSummaries.forEmployees(reportIds, currentYear),
      this.balanceSummaries.bookedAfter(reportIds, currentYear),
      this.employeeDirectory.getByIds(reportIds),
    ]);
    const summaries = [...thisYear, ...laterYears];
    const names = new Map(
      employees.map((employee) => [employee.id, `${employee.firstName} ${employee.lastName}`]),
    );
    return summaries
      .map((summary) => ({
        ...summary,
        employeeName: names.get(summary.employeeId) ?? 'Employee',
      }))
      .sort(
        (left, right) =>
          left.employeeName.localeCompare(right.employeeName) ||
          left.periodYear - right.periodYear ||
          left.leaveTypeName.localeCompare(right.leaveTypeName),
      );
  }

  @Mutation(() => LeaveRequestView)
  @UseGuards(PermissionsGuard)
  @RequirePermissions(PERMISSIONS.leaveReportsManage)
  async approveReportLeaveRequest(
    @Args('input') input: ReviewLeaveRequestInput,
  ): Promise<LeaveRequestView> {
    const request = await this.leaveRequestService.approve(
      input.leaveRequestId,
      await this.currentDecider(false),
      input.note ?? undefined,
    );
    return this.toView(request);
  }

  @Mutation(() => LeaveRequestView)
  @UseGuards(PermissionsGuard)
  @RequirePermissions(PERMISSIONS.leaveReportsManage)
  async rejectReportLeaveRequest(
    @Args('input') input: ReviewLeaveRequestInput,
  ): Promise<LeaveRequestView> {
    const request = await this.leaveRequestService.reject(
      input.leaveRequestId,
      await this.currentDecider(false),
      input.note ?? undefined,
    );
    return this.toView(request);
  }

  @Query(() => [LeaveTypeView])
  async leaveTypes(): Promise<LeaveTypeView[]> {
    return (await this.leaveTypeService.list()).map(toLeaveTypeView);
  }

  @Mutation(() => LeaveTypeView)
  @UseGuards(PermissionsGuard)
  @RequirePermissions(PERMISSIONS.leaveApprove)
  async createLeaveType(@Args('input') input: CreateLeaveTypeInput): Promise<LeaveTypeView> {
    const leaveType = await this.leaveTypeService.create({
      name: input.name,
      code: input.code,
      unit: input.unit as LeaveUnit | undefined,
      paid: input.paid,
      requiresApproval: input.requiresApproval,
      defaultAnnualEntitlement: input.defaultAnnualEntitlement,
    });
    return toLeaveTypeView(leaveType);
  }

  @Query(() => [LeaveRequestView])
  @UseGuards(PermissionsGuard)
  @RequirePermissions(PERMISSIONS.leaveTeamRead)
  async leaveRequests(
    @Args('employeeId', { type: () => ID }) employeeId: string,
  ): Promise<LeaveRequestView[]> {
    const requests = await this.leaveRequestService.listForEmployee(toId<EmployeeId>(employeeId));
    return this.toViews(requests);
  }

  @Query(() => [LeaveRequestView])
  @UseGuards(PermissionsGuard)
  @RequirePermissions(PERMISSIONS.leaveTeamRead)
  async leaveRequestInbox(): Promise<LeaveRequestView[]> {
    return this.toViews(await this.leaveRequestService.listAll());
  }

  // Filing leave on someone else's behalf is an HR action. It was guarded by
  // leave:team:read (a read permission held by Finance and client roles), which
  // let a client member create requests for staff (access test, 17 Nov 2026).
  @Mutation(() => LeaveRequestView)
  @UseGuards(PermissionsGuard)
  @RequirePermissions(PERMISSIONS.leaveApprove)
  async submitLeaveRequest(
    @Args('input') input: SubmitLeaveRequestInput,
  ): Promise<LeaveRequestView> {
    const request = await this.leaveRequestService.submit({
      employeeId: toId<EmployeeId>(input.employeeId),
      leaveTypeId: toId<LeaveTypeId>(input.leaveTypeId),
      startDate: input.startDate,
      endDate: input.endDate,
      reason: input.reason ?? null,
      holidayCalendarId: input.holidayCalendarId
        ? toId<HolidayCalendarId>(input.holidayCalendarId)
        : null,
      requestedByUserId: input.requestedByUserId ? toId<UserId>(input.requestedByUserId) : null,
    });
    return this.toView(request);
  }

  @Mutation(() => LeaveRequestView)
  @UseGuards(PermissionsGuard)
  @RequirePermissions(PERMISSIONS.leaveApprove)
  async approveLeaveRequest(
    @Args('input') input: DecideLeaveRequestInput,
  ): Promise<LeaveRequestView> {
    // Decide as the session user; the input's decidedByUserId is ignored so a
    // caller cannot record a decision under someone else's name.
    const request = await this.leaveRequestService.approve(
      input.leaveRequestId,
      await this.currentDecider(true),
      input.note,
    );
    return this.toView(request);
  }

  @Mutation(() => LeaveRequestView)
  @UseGuards(PermissionsGuard)
  @RequirePermissions(PERMISSIONS.leaveApprove)
  async rejectLeaveRequest(
    @Args('input') input: DecideLeaveRequestInput,
  ): Promise<LeaveRequestView> {
    // Decide as the session user; see approveLeaveRequest.
    const request = await this.leaveRequestService.reject(
      input.leaveRequestId,
      await this.currentDecider(true),
      input.note,
    );
    return this.toView(request);
  }

  @Mutation(() => LeaveRequestView)
  @UseGuards(PermissionsGuard)
  @RequirePermissions(PERMISSIONS.leaveApprove)
  async approveTeamLeaveRequest(
    @Args('input') input: ReviewLeaveRequestInput,
  ): Promise<LeaveRequestView> {
    const request = await this.leaveRequestService.approve(
      input.leaveRequestId,
      await this.currentDecider(true),
      input.note ?? undefined,
    );
    return this.toView(request);
  }

  @Mutation(() => LeaveRequestView)
  @UseGuards(PermissionsGuard)
  @RequirePermissions(PERMISSIONS.leaveApprove)
  async rejectTeamLeaveRequest(
    @Args('input') input: ReviewLeaveRequestInput,
  ): Promise<LeaveRequestView> {
    const request = await this.leaveRequestService.reject(
      input.leaveRequestId,
      await this.currentDecider(true),
      input.note ?? undefined,
    );
    return this.toView(request);
  }

  @Query(() => [LeaveBalanceView])
  @UseGuards(PermissionsGuard)
  @RequirePermissions(PERMISSIONS.leaveOwnRead)
  async myLeaveBalances(): Promise<LeaveBalanceView[]> {
    const user = await this.authService.getCurrentUser();
    if (!user.employeeId) {
      throw new NotFoundError('No employee record is linked to this account');
    }
    return (await this.leaveBalanceService.listForEmployee(user.employeeId)).map(
      toLeaveBalanceView,
    );
  }

  @Query(() => [LeaveRequestView])
  @UseGuards(PermissionsGuard)
  @RequirePermissions(PERMISSIONS.leaveOwnRead)
  async myLeaveRequests(): Promise<LeaveRequestView[]> {
    const user = await this.authService.getCurrentUser();
    if (!user.employeeId) {
      throw new NotFoundError('No employee record is linked to this account');
    }
    return this.toViews(await this.leaveRequestService.listForEmployee(user.employeeId));
  }

  @Query(() => [HolidayView])
  @UseGuards(PermissionsGuard)
  @RequirePermissions(PERMISSIONS.holidayRead)
  async upcomingHolidays(
    @Args('from') from: string,
    @Args('to') to: string,
  ): Promise<HolidayView[]> {
    return (await this.holidayService.listUpcoming(from, to)).map(toHolidayView);
  }

  @Query(() => [HolidayView])
  @UseGuards(PermissionsGuard)
  @RequirePermissions(PERMISSIONS.holidayRead)
  async myUpcomingHolidays(
    @Args('from') from: string,
    @Args('to') to: string,
  ): Promise<HolidayView[]> {
    const user = await this.authService.getCurrentUser();
    if (user.employeeId) {
      try {
        const employee = await this.employeeService.getById(user.employeeId);
        if (employee.holidayCalendarId) {
          return (await this.holidayService.listUpcomingForCalendar(employee.holidayCalendarId, from as never, to as never)).map(toHolidayView);
        }
      } catch {
        // fall through to generic list
      }
    }
    return (await this.holidayService.listUpcoming(from as never, to as never)).map(toHolidayView);
  }

  @Mutation(() => LeaveRequestView)
  @UseGuards(PermissionsGuard)
  @RequirePermissions(PERMISSIONS.leaveOwnWrite)
  async submitMyLeaveRequest(
    @Args('input') input: SubmitMyLeaveRequestInput,
  ): Promise<LeaveRequestView> {
    const user = await this.authService.getCurrentUser();
    if (!user.employeeId) {
      throw new NotFoundError('No employee record is linked to this account');
    }
    let holidayCalendarId: HolidayCalendarId | null = input.holidayCalendarId ? toId<HolidayCalendarId>(input.holidayCalendarId) : null;
    if (!holidayCalendarId) {
      try {
        const employee = await this.employeeService.getById(user.employeeId);
        holidayCalendarId = employee.holidayCalendarId;
      } catch {
        holidayCalendarId = null;
      }
    }
    const request = await this.leaveRequestService.submit({
      employeeId: user.employeeId,
      leaveTypeId: toId<LeaveTypeId>(input.leaveTypeId),
      startDate: input.startDate,
      endDate: input.endDate,
      reason: input.reason ?? null,
      holidayCalendarId,
      requestedByUserId: toId<UserId>(user.id),
    });
    return this.toView(request);
  }

  // ---- Per-employee entitlement overrides (Phase 4) ----

  @Query(() => [EmployeeLeaveEntitlementView])
  @UseGuards(PermissionsGuard)
  @RequirePermissions(PERMISSIONS.leaveApprove)
  async employeeLeaveEntitlements(@Args('employeeId', { type: () => ID }) employeeId: string): Promise<EmployeeLeaveEntitlementView[]> {
    const rows = await this.entitlementService.listForEmployee(toId<EmployeeId>(employeeId));
    return rows.map(toEntitlementView);
  }

  @Query(() => [EmployeeLeaveEntitlementView])
  @UseGuards(PermissionsGuard)
  @RequirePermissions(PERMISSIONS.leaveOwnRead)
  async myLeaveEntitlements(): Promise<EmployeeLeaveEntitlementView[]> {
    const user = await this.authService.getCurrentUser();
    if (!user.employeeId) throw new NotFoundError('No employee record is linked to this account');
    const rows = await this.entitlementService.listForEmployee(user.employeeId);
    return rows.map(toEntitlementView);
  }

  @Mutation(() => EmployeeLeaveEntitlementView)
  @UseGuards(PermissionsGuard)
  @RequirePermissions(PERMISSIONS.leaveApprove)
  async upsertLeaveEntitlement(@Args('input') input: UpsertLeaveEntitlementInput): Promise<EmployeeLeaveEntitlementView> {
    const user = await this.authService.getCurrentUser();
    const row = await this.entitlementService.upsert({
      employeeId: toId<EmployeeId>(input.employeeId),
      leaveTypeId: toId<LeaveTypeId>(input.leaveTypeId),
      annualEntitlement: input.annualEntitlement,
      validFrom: input.validFrom,
      validTo: input.validTo ?? null,
      updatedByUserId: toId<UserId>(user.id),
    });
    return toEntitlementView(row);
  }
}
