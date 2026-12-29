import {
  formatDate,
  toId,
  type DomainEvent,
  type EmployeeId,
  type OrganizationId,
  type UserId,
} from '@hrms/shared';
import { Injectable, Logger, type OnModuleInit } from '@nestjs/common';

import { AuthService } from '../../../core/auth/auth.service';
import { ConfigService } from '../../../core/config/config.service';
import { EventBus } from '../../../core/events/event-bus.service';
import { IdempotencyService } from '../../../core/events/idempotency.service';
import { NotificationService } from '../../../core/notifications/notification.service';
import { TenantContextService } from '../../../core/tenancy/tenant-context.service';
import { EmployeeDirectoryService } from '../../employee/employee-directory.service';
import { OrganizationService } from '../../organization/organization.service';
import type { LeaveRequest } from '../entities/leave-request.entity';
import { LeaveRequestService } from '../leave-request.service';
import { LeaveTypeService } from '../leave-type.service';

const SLACK_CONSUMER = 'leave.notify-slack';
const EMAIL_CONSUMER = 'leave.notify-email';

type LeaveEvent = Extract<
  DomainEvent,
  { readonly name: 'leave.requested' | 'leave.approved' | 'leave.rejected' | 'leave.cancelled' }
>;

const LEAVE_EVENTS: readonly LeaveEvent['name'][] = [
  'leave.requested',
  'leave.approved',
  'leave.rejected',
  'leave.cancelled',
];

// Everything a message needs, read once in the event's workspace.
type LeaveFacts = {
  readonly request: LeaveRequest;
  readonly workspaceName: string;
  readonly employeeName: string;
  readonly employeeEmail: string | null;
  readonly leaveTypeName: string;
  readonly approverName: string | null;
  readonly approverEmail: string | null;
  readonly deciderName: string | null;
};

const fullName = (employee: { readonly firstName: string; readonly lastName: string }): string =>
  `${employee.firstName} ${employee.lastName}`;

// Tells people about leave without email being set up. Each request and
// decision posts to the leave Slack channel; the manager and the employee are
// emailed as well once email is configured (until then that consumer does
// nothing). Slack and email are separate consumers so a failed Slack post,
// retried by the outbox, never sends an email twice. Reasons are never sent:
// a sick leave reason is private.
@Injectable()
export class LeaveNotificationsConsumer implements OnModuleInit {
  private readonly logger = new Logger(LeaveNotificationsConsumer.name);

  constructor(
    private readonly eventBus: EventBus,
    private readonly idempotency: IdempotencyService,
    private readonly notifications: NotificationService,
    private readonly config: ConfigService,
    private readonly tenantContext: TenantContextService,
    private readonly leaveRequests: LeaveRequestService,
    private readonly leaveTypes: LeaveTypeService,
    private readonly employeeDirectory: EmployeeDirectoryService,
    private readonly authService: AuthService,
    private readonly organizations: OrganizationService,
  ) {}

  onModuleInit(): void {
    for (const eventName of LEAVE_EVENTS) {
      this.eventBus.register(eventName, SLACK_CONSUMER, (event) => this.postToSlack(event));
      this.eventBus.register(eventName, EMAIL_CONSUMER, (event) => this.sendEmails(event));
    }
  }

  private appUrl(path: string): string {
    return `${this.config.get('WEB_APP_URL').replace(/\/+$/, '')}${path}`;
  }

  private async postToSlack(event: DomainEvent): Promise<void> {
    if (!isLeaveEvent(event)) return;
    await this.idempotency.runOnce(SLACK_CONSUMER, event, async () => {
      const facts = await this.loadFacts(event);
      if (!facts) return;
      const { request } = facts;
      const common = {
        employeeName: facts.employeeName,
        leaveTypeName: facts.leaveTypeName,
        startDate: formatDate(request.startDate),
        endDate: formatDate(request.endDate),
        dayCount: Number(request.dayCount).toFixed(1),
        workspaceName: facts.workspaceName,
        leaveUrl: this.appUrl('/leave'),
      };
      if (event.name === 'leave.requested') {
        await this.notifications.sendSlack({
          channel: 'leave',
          templateKey: 'leaveRequested',
          data: { ...common, waitingOn: this.waitingOn(facts) },
        });
      } else if (event.name === 'leave.cancelled') {
        await this.notifications.sendSlack({ channel: 'leave', templateKey: 'leaveCancelled', data: common });
      } else {
        await this.notifications.sendSlack({
          channel: 'leave',
          templateKey: 'leaveDecided',
          data: {
            ...common,
            decision: event.name === 'leave.approved' ? 'approved' : 'rejected',
            deciderName: facts.deciderName ?? 'HR',
            override: request.decidedAs === 'hr' && request.approverEmployeeId !== null,
          },
        });
      }
      this.logger.log(`Posted ${event.name} for leave request ${request.id} to Slack`);
    });
  }

  private async sendEmails(event: DomainEvent): Promise<void> {
    if (!isLeaveEvent(event) || !this.notifications.emailDelivers) return;
    await this.idempotency.runOnce(EMAIL_CONSUMER, event, async () => {
      const facts = await this.loadFacts(event);
      if (!facts) return;
      const { request } = facts;
      const common = {
        employeeName: facts.employeeName,
        leaveTypeName: facts.leaveTypeName,
        startDate: formatDate(request.startDate),
        endDate: formatDate(request.endDate),
        dayCount: Number(request.dayCount).toFixed(1),
      };
      if (event.name === 'leave.requested' || event.name === 'leave.cancelled') {
        // The manager hears about it; a request with HR has no one address.
        if (!facts.approverEmail) return;
        await this.notifications.send({
          channel: 'email',
          to: facts.approverEmail,
          templateKey: event.name === 'leave.requested' ? 'leaveRequested' : 'leaveCancelled',
          data: { ...common, recipientName: facts.approverName ?? 'there', actionUrl: this.appUrl('/me/leave') },
        });
        return;
      }
      if (!facts.employeeEmail) return;
      await this.notifications.send({
        channel: 'email',
        to: facts.employeeEmail,
        templateKey: 'leaveDecided',
        data: {
          ...common,
          recipientName: facts.employeeName,
          decision: event.name === 'leave.approved' ? 'approved' : 'rejected',
          deciderName: facts.deciderName ?? 'HR',
          note: request.decisionNote ?? '',
          actionUrl: this.appUrl('/me/leave'),
        },
      });
    });
  }

  private waitingOn(facts: LeaveFacts): string {
    if (facts.request.approverEmployeeId === null) return 'Waiting on HR: no manager is set';
    if (facts.approverEmail === null) {
      return `Waiting on HR: ${facts.approverName ?? 'their manager'} has no login yet`;
    }
    return `Waiting on ${facts.approverName ?? 'their manager'}`;
  }

  private loadFacts(event: LeaveEvent): Promise<LeaveFacts | null> {
    return this.tenantContext.run({ organizationId: event.tenantId, userId: null }, async () => {
      const request = await this.leaveRequests.getById(event.payload.leaveRequestId);
      if (!request) return null;
      const approverId = request.approverEmployeeId;
      const [leaveType, organization, employees, logins, deciders] = await Promise.all([
        this.leaveTypes.getById(request.leaveTypeId).catch(() => null),
        this.organizations.getById(toId<OrganizationId>(event.tenantId)),
        this.employeeDirectory.getByIds(approverId ? [request.employeeId, approverId] : [request.employeeId]),
        this.authService.usersForEmployees(approverId ? [request.employeeId, approverId] : [request.employeeId]),
        this.authService.usersByIds(request.decidedByUserId ? [toId<UserId>(request.decidedByUserId)] : []),
      ]);
      const employee = employees.find((entry) => entry.id === request.employeeId);
      const approver = approverId ? employees.find((entry) => entry.id === approverId) : undefined;
      const emailFor = (employeeId: EmployeeId | null): string | null =>
        employeeId ? (logins.find((login) => login.employeeId === employeeId)?.email ?? null) : null;
      const decider = deciders[0];
      let deciderName: string | null = null;
      if (decider) {
        const deciderEmployee = decider.employeeId
          ? (await this.employeeDirectory.getByIds([decider.employeeId]))[0]
          : undefined;
        deciderName = deciderEmployee ? fullName(deciderEmployee) : decider.email;
      }
      return {
        request,
        workspaceName: organization?.displayName ?? '',
        employeeName: employee ? fullName(employee) : 'An employee',
        employeeEmail: emailFor(request.employeeId),
        leaveTypeName: leaveType?.name ?? 'leave',
        approverName: approver ? fullName(approver) : null,
        approverEmail: emailFor(approverId),
        deciderName,
      };
    });
  }
}

const isLeaveEvent = (event: DomainEvent): event is LeaveEvent =>
  (LEAVE_EVENTS as readonly string[]).includes(event.name);
