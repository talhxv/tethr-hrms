import type {
  AnnouncementAudience,
  EmployeeDocumentVisibility,
  EmployeeOffboardingTaskStatus,
  FeedbackCategory,
  FeedbackStatus,
  FormTarget,
  HiringRequestStatus,
  InvoiceType,
  OnboardingAutomationStep,
  SeparationType,
} from '../domain/enums';
import type {
  AnnouncementId,
  ApplicationId,
  AssignmentId,
  BillingGroupId,
  BonusAwardId,
  CandidateId,
  DocumentId,
  EmployeeAssessmentId,
  EmployeeDocumentLinkId,
  EmployeeEducationId,
  EmployeeExitInterviewId,
  EmployeeId,
  EmployeeFeedbackId,
  EmployeeLeaveEntitlementId,
  EmployeeOffboardingTaskId,
  EmployeePersonalDetailsId,
  EmployeeSeparationId,
  EmployeeWorkHistoryId,
  FormId,
  FormSubmissionId,
  HiringRequestId,
  InvoiceId,
  LeaveRequestId,
  LeadId,
  LeaveTypeId,
  OnboardingAutomationRunId,
  OnboardingCaseId,
  OrganizationId,
  PayrollRunId,
  PositionId,
  SalaryRevisionId,
  SalaryStructureId,
  TimesheetId,
  UserId,
} from '../ids/branded-id';

// The catalog of domain events. Adding an event = add its name here and its
// payload below; the coverage assertion at the bottom fails to compile if the
// two ever drift apart. This list is the contract publishers and consumers share
// (plan.md §5.2) — the bus/outbox implementation lives in @hrms/api.
export const DOMAIN_EVENT_NAMES = [
  'organization.created',
  'employee.created',
  'employee.updated',
  'employee.terminated',
  'employee.removed',
  'employee.separationRecorded',
  'employee.personalDetailsUpdated',
  'employee.educationRecorded',
  'employee.workHistoryRecorded',
  'employee.exitInterviewRecorded',
  'employee.offboardingTaskUpdated',
  'assignment.created',
  'assignment.updated',
  'assignment.ended',
  'user.created',
  'user.linkedToEmployee',
  'leave.requested',
  'leave.approved',
  'leave.rejected',
  'leave.cancelled',
  'leave.entitlementUpdated',
  'timesheet.submitted',
  'timesheet.locked',
  'compensation.revised',
  'compensation.taxProfileChanged',
  'benefits.enrollmentChanged',
  'hiringRequest.submitted',
  'hiringRequest.updated',
  'offer.created',
  'offer.sent',
  'offer.withdrawn',
  'offer.accepted',
  'candidate.deleted',
  'lead.captured',
  'lead.booked',
  'form.submitted',
  'announcement.published',
  'employeeFeedback.submitted',
  'employeeFeedback.updated',
  'employeeAssessment.recorded',
  'employeeDocument.attached',
  'bonus.awarded',
  'payroll.finalized',
  'invoice.issued',
  'onboarding.automationRequested',
  'onboarding.offerResponded',
  'onboarding.documentsReady',
] as const;

export type DomainEventName = (typeof DOMAIN_EVENT_NAMES)[number];

// Payload shape per event. Payloads reference other modules by branded ID only
// (non-negotiable #2) and snapshot the few primitive facts a consumer needs so
// it does not have to call back synchronously for them.
export type DomainEventPayloads = {
  'organization.created': { readonly organizationId: OrganizationId; readonly legalName: string };
  'employee.created': { readonly employeeId: EmployeeId };
  'employee.updated': {
    readonly employeeId: EmployeeId;
    readonly changedFields: readonly string[];
  };
  'employee.terminated': {
    readonly employeeId: EmployeeId;
    readonly effectiveDate: string;
    readonly reason: string;
  };
  // A hire that never started was undone (its candidate was deleted): the
  // employee record is gone. Modules drop what the hire created for them
  // automatically (assignment, salary record, onboarding tasks, entitlements).
  'employee.removed': {
    readonly employeeId: EmployeeId;
    readonly employeeNumber: string;
    readonly reason: string;
  };
  'employee.separationRecorded': {
    readonly employeeSeparationId: EmployeeSeparationId;
    readonly employeeId: EmployeeId;
    readonly type: SeparationType;
  };
  'employee.personalDetailsUpdated': {
    readonly employeePersonalDetailsId: EmployeePersonalDetailsId;
    readonly employeeId: EmployeeId;
  };
  'employee.educationRecorded': {
    readonly employeeEducationId: EmployeeEducationId;
    readonly employeeId: EmployeeId;
  };
  'employee.workHistoryRecorded': {
    readonly employeeWorkHistoryId: EmployeeWorkHistoryId;
    readonly employeeId: EmployeeId;
  };
  'employee.exitInterviewRecorded': {
    readonly employeeExitInterviewId: EmployeeExitInterviewId;
    readonly employeeId: EmployeeId;
    readonly separationId: EmployeeSeparationId;
  };
  'employee.offboardingTaskUpdated': {
    readonly employeeOffboardingTaskId: EmployeeOffboardingTaskId;
    readonly employeeId: EmployeeId;
    readonly status: EmployeeOffboardingTaskStatus;
  };
  'assignment.created': {
    readonly assignmentId: AssignmentId;
    readonly employeeId: EmployeeId;
    readonly positionId: PositionId;
    readonly effectiveDate: string;
  };
  // A correction to an assignment that has not taken effect yet — same-day
  // reassignment, typically fixing a mistake rather than dating a real change.
  'assignment.updated': {
    readonly assignmentId: AssignmentId;
    readonly employeeId: EmployeeId;
    readonly reportsToEmployeeId: EmployeeId | null;
    readonly effectiveDate: string;
  };
  'assignment.ended': {
    readonly assignmentId: AssignmentId;
    readonly employeeId: EmployeeId;
    readonly effectiveDate: string;
  };
  'user.created': { readonly userId: UserId };
  'user.linkedToEmployee': { readonly userId: UserId; readonly employeeId: EmployeeId };
  'leave.requested': {
    readonly leaveRequestId: LeaveRequestId;
    readonly employeeId: EmployeeId;
    readonly leaveTypeId: LeaveTypeId;
    readonly startDate: string;
    readonly endDate: string;
    readonly dayCount: number;
  };
  'leave.approved': {
    readonly leaveRequestId: LeaveRequestId;
    readonly employeeId: EmployeeId;
    readonly leaveTypeId: LeaveTypeId;
    readonly startDate: string;
    readonly endDate: string;
    readonly dayCount: number;
  };
  'leave.rejected': { readonly leaveRequestId: LeaveRequestId; readonly employeeId: EmployeeId };
  'leave.cancelled': { readonly leaveRequestId: LeaveRequestId; readonly employeeId: EmployeeId };
  'leave.entitlementUpdated': {
    readonly employeeLeaveEntitlementId: EmployeeLeaveEntitlementId;
    readonly employeeId: EmployeeId;
    readonly leaveTypeId: LeaveTypeId;
  };
  'timesheet.submitted': {
    readonly timesheetId: TimesheetId;
    readonly employeeId: EmployeeId;
    readonly periodStart: string;
    readonly periodEnd: string;
  };
  'timesheet.locked': {
    readonly timesheetId: TimesheetId;
    readonly employeeId: EmployeeId;
    readonly periodStart: string;
    readonly periodEnd: string;
    readonly totalHours: number;
  };
  'compensation.revised': {
    readonly salaryRevisionId: SalaryRevisionId;
    readonly employeeId: EmployeeId;
    readonly salaryStructureId: SalaryStructureId;
    readonly effectiveDate: string;
    readonly currency: string;
    readonly annualAmount: number;
  };
  // A tax profile change inside a draft run's period makes its withholding
  // stale the same way a raise does.
  'compensation.taxProfileChanged': {
    readonly taxProfileId: string;
    readonly employeeId: EmployeeId;
    readonly effectiveDate: string;
  };
  // Enrollment changes invalidate the benefits lines on open drafts. Plan edits
  // are templates for future enrollments (existing enrollments carry snapshots),
  // so they publish nothing.
  'benefits.enrollmentChanged': {
    readonly enrollmentId: string;
    readonly employeeId: EmployeeId;
    readonly effectiveDate: string;
  };
  'hiringRequest.submitted': {
    readonly hiringRequestId: HiringRequestId;
    readonly positionTitle: string;
  };
  'hiringRequest.updated': {
    readonly hiringRequestId: HiringRequestId;
    readonly status: HiringRequestStatus;
    // Carried so the notification consumer can name the request without a
    // second lookup in another aggregate.
    readonly positionTitle: string;
  };
  // An internal offer draft was created. Onboarding consumes this to create
  // the case and ask n8n to prepare the Gmail draft; it is not sent yet.
  'offer.created': {
    readonly offerId: string;
    readonly applicationId: ApplicationId;
    readonly createdByUserId: UserId;
  };
  // HR confirmed that the Gmail draft was actually sent to the candidate.
  'offer.sent': {
    readonly offerId: string;
    readonly applicationId: ApplicationId;
    readonly sentByUserId: UserId;
  };
  // HR pulled a draft or sent offer. Onboarding closes the case and switches
  // off the candidate's portal login (it exists from the offer draft on, since
  // the draft carries the portal link).
  'offer.withdrawn': {
    readonly offerId: string;
    readonly applicationId: ApplicationId;
    readonly withdrawnByUserId: UserId | null;
  };
  // A visitor submitted the website's Book a call form. Carries what the team
  // alert names, so the consumer needs no second lookup.
  'lead.captured': {
    readonly leadId: LeadId;
    readonly name: string;
    readonly title: string;
    readonly company: string;
    readonly email: string;
    readonly challenge: string;
    readonly headcount: string;
    readonly timeline: string;
    readonly verified: boolean;
  };
  'lead.booked': {
    readonly leadId: LeadId;
    readonly name: string;
    readonly company: string;
    readonly callStartsAt: string;
    readonly meetingLink: string | null;
  };
  'offer.accepted': {
    // The hire is complete; compensation records the employee's first revision
    // from these snapshotted terms instead of a synchronous cross-module call.
    readonly offerId: string;
    readonly applicationId: ApplicationId;
    readonly employeeId: EmployeeId;
    readonly annualAmount: number;
    readonly currency: string;
    readonly effectiveDate: string;
    readonly acceptedByUserId: UserId | null;
  };
  // HR deleted a candidate. Recruitment already removed its own records (and
  // undid an unused hire); each offer names the employer workspace its
  // onboarding lives in, so onboarding can remove the cases, runs and portal
  // logins without reading recruitment's tables. employeeKept: the hire was a
  // real employee, so it was made inactive instead of removed; their
  // onboarding (and signed contract) is kept as part of their record.
  'candidate.deleted': {
    readonly candidateId: CandidateId;
    readonly offers: readonly {
      readonly offerId: string;
      readonly employerOrganizationId: OrganizationId;
      readonly hiredEmployeeId: EmployeeId | null;
      readonly employeeKept: boolean;
    }[];
    readonly deletedByUserId: UserId | null;
  };
  'form.submitted': {
    readonly formId: FormId;
    readonly submissionId: FormSubmissionId;
    // What the form feeds (e.g. 'application'); the projection consumer keys
    // its mapping on this.
    readonly target: FormTarget;
  };
  'announcement.published': {
    readonly announcementId: AnnouncementId;
    readonly title: string;
    readonly audience: AnnouncementAudience;
  };
  'employeeFeedback.submitted': {
    readonly employeeFeedbackId: EmployeeFeedbackId;
    readonly employeeId: EmployeeId;
    readonly category: FeedbackCategory;
  };
  'employeeFeedback.updated': {
    readonly employeeFeedbackId: EmployeeFeedbackId;
    readonly status: FeedbackStatus;
  };
  'employeeAssessment.recorded': {
    readonly employeeAssessmentId: EmployeeAssessmentId;
    readonly employeeId: EmployeeId;
    readonly title: string;
  };
  'employeeDocument.attached': {
    readonly employeeDocumentLinkId: EmployeeDocumentLinkId;
    readonly employeeId: EmployeeId;
    readonly documentId: DocumentId;
    readonly visibility: EmployeeDocumentVisibility;
  };
  'bonus.awarded': {
    readonly bonusAwardId: BonusAwardId;
    readonly employeeId: EmployeeId;
    readonly amount: number;
    readonly currency: string;
  };
  'payroll.finalized': {
    readonly payrollRunId: PayrollRunId;
    readonly periodYear: number;
    readonly periodMonth: number;
    readonly currency: string;
    readonly payslipCount: number;
    readonly totalNetPay: number;
    // Cost facts the billing reconciliation consumes without reaching back into
    // payroll tables: gross payable and gross + employer contributions.
    readonly grossTotal: number;
    readonly employerCostTotal: number;
    readonly payDate: string;
  };
  'invoice.issued': {
    readonly invoiceId: InvoiceId;
    readonly invoiceNumber: string;
    readonly billingGroupId: BillingGroupId;
    readonly invoiceType: InvoiceType;
    readonly currency: string;
    readonly totalAmount: number;
    readonly issueDate: string;
    readonly dueDate: string;
  };
  // HR asked the external workflow (n8n) for a document step; the relay hands
  // the run over outside the request, so a slow webhook never blocks the UI.
  'onboarding.automationRequested': {
    readonly onboardingAutomationRunId: OnboardingAutomationRunId;
    readonly onboardingCaseId: OnboardingCaseId;
    readonly step: OnboardingAutomationStep;
  };
  // The workflow finished the contract step: the contract and the salary
  // letter are in Drive and waiting for HR's review (ndaUrl stays null; there
  // is no NDA in use). The links are
  // snapshots of what was filed, so the Slack notice needs no second lookup.
  // salaryLetterUrl is null when no letter was needed (see `note`).
  'onboarding.documentsReady': {
    readonly onboardingCaseId: OnboardingCaseId;
    readonly onboardingAutomationRunId: OnboardingAutomationRunId;
    readonly candidateName: string;
    readonly employerName: string;
    readonly jobTitle: string;
    readonly contractUrl: string | null;
    readonly ndaUrl: string | null;
    readonly salaryLetterUrl: string | null;
    readonly documentsFolderUrl: string | null;
    readonly note: string | null;
  };
  // The candidate accepted or declined in the pre-hire portal. Published in
  // the employer's workspace; the hiring side settles the offer from it.
  'onboarding.offerResponded': {
    readonly onboardingCaseId: OnboardingCaseId;
    readonly offerId: string;
    readonly hiringOrganizationId: OrganizationId;
    readonly issuedByUserId: UserId;
    readonly response: 'accepted' | 'declined';
  };
};

// The pairing a publisher constructs: a name and its matching payload. Mismatch
// the two and it will not compile. Distributive over the name so the default
// (all names) is a discriminated union on `name` — narrowing on `event.name`
// then narrows `event.payload` to that event's exact shape.
export type DomainEventInput<TName extends DomainEventName = DomainEventName> =
  TName extends DomainEventName
    ? { readonly name: TName; readonly payload: DomainEventPayloads[TName] }
    : never;

type DomainEventEnvelope = {
  readonly eventId: string;
  readonly tenantId: OrganizationId;
  readonly occurredAt: string;
  readonly version: number;
};

// The full envelope once persisted/published. `eventId` is the idempotency key —
// consumers MUST dedupe on it (plan.md §10, "event reliability"). `tenantId`
// keeps every event tenant-scoped end to end. Also a discriminated union on `name`.
export type DomainEvent<TName extends DomainEventName = DomainEventName> =
  TName extends DomainEventName ? DomainEventInput<TName> & DomainEventEnvelope : never;

// Compile-time guard: every name in DOMAIN_EVENT_NAMES must have a payload entry,
// and vice versa. If they drift, `_AssertNamesCovered` resolves to a type that
// `never` is not assignable to — a build error pointing right here.
type _MissingPayload = Exclude<DomainEventName, keyof DomainEventPayloads>;
type _ExtraPayload = Exclude<keyof DomainEventPayloads, DomainEventName>;
const _assertNamesCovered: _MissingPayload | _ExtraPayload extends never ? true : never = true;
void _assertNamesCovered;
