import { Field, Float, ID, Int, ObjectType } from '@nestjs/graphql';

import type { OnboardingAutomationRun } from '../entities/onboarding-automation-run.entity';
import type { OnboardingCase } from '../entities/onboarding-case.entity';
import type { OnboardingAutomationSettingsRecord } from '../onboarding-automation.service';
import type { HrOnboardingView, InviteDescription } from '../pre-hire-onboarding.service';

const iso = (value: Date | null): string | null => (value ? value.toISOString() : null);

// What the candidate sees of their own case: the offer terms and their own
// progress. No internal ids beyond what the portal needs.
@ObjectType('PreHireOnboarding')
export class PreHireOnboardingView {
  @Field(() => ID)
  id!: string;

  // One of ONBOARDING_CASE_STATUSES (@hrms/shared).
  @Field()
  status!: string;

  @Field()
  candidateName!: string;

  @Field()
  employerName!: string;

  @Field()
  jobTitle!: string;

  @Field(() => Float, {
    deprecationReason: 'Offers are monthly now; use monthlySalary. This is monthlySalary × 12.',
  })
  annualSalary!: number;

  @Field(() => Float)
  monthlySalary!: number;

  @Field()
  salaryCurrency!: string;

  @Field()
  startDate!: string;

  @Field(() => Int, { nullable: true })
  probationDays!: number | null;

  @Field(() => Int, { nullable: true })
  noticePeriodDays!: number | null;

  @Field(() => String, { nullable: true })
  respondedAt!: string | null;

  @Field()
  hasEmployeeRecord!: boolean;

  @Field(() => String, { nullable: true })
  formSubmittedAt!: string | null;

  // When HR sent the contract. The contract link stays hidden from the
  // candidate until then.
  @Field(() => String, { nullable: true })
  contractSentAt!: string | null;

  @Field(() => String, { nullable: true })
  contractSignedAt!: string | null;

  @Field(() => String, { nullable: true })
  activatedAt!: string | null;

  // Until when the offer stands (the letter's "valid until").
  @Field()
  offerValidUntil!: string;

  // One of EMPLOYMENT_BASES (@hrms/shared).
  @Field()
  employmentBasis!: string;

  @Field(() => String, { nullable: true })
  partTimeStartDate!: string | null;

  @Field(() => String, { nullable: true })
  partTimeEndDate!: string | null;

  @Field(() => String, { nullable: true })
  offerLetterUrl!: string | null;

  @Field(() => String, { nullable: true })
  contractUrl!: string | null;

  // No NDA is in use; kept for older clients, and null until a contract is sent.
  @Field(() => String, { nullable: true })
  ndaUrl!: string | null;
}

@ObjectType('OnboardingAutomationRun')
export class OnboardingAutomationRunView {
  @Field(() => ID)
  id!: string;

  // One of ONBOARDING_AUTOMATION_STEPS (@hrms/shared).
  @Field()
  step!: string;

  // One of ONBOARDING_AUTOMATION_RUN_STATUSES (@hrms/shared).
  @Field()
  status!: string;

  @Field(() => String, { nullable: true })
  documentUrl!: string | null;

  @Field(() => String, { nullable: true })
  message!: string | null;

  @Field()
  createdAt!: string;

  @Field(() => String, { nullable: true })
  completedAt!: string | null;
}

// HR's view of a hire's onboarding (from the hiring board).
@ObjectType('OnboardingCase')
export class OnboardingCaseView extends PreHireOnboardingView {
  @Field(() => ID)
  offerId!: string;

  @Field()
  offerStatus!: string;

  // Null when the offer never went out (a draft, or withdrawn as one).
  @Field(() => String, { nullable: true })
  offerSentAt!: string | null;

  @Field()
  personalEmail!: string;

  @Field(() => ID, { nullable: true })
  employeeId!: string | null;

  // The Employee ID the letters print (null until the record exists).
  @Field(() => String, { nullable: true })
  employeeNumber!: string | null;

  @Field(() => ID, { nullable: true })
  formSubmissionId!: string | null;

  @Field(() => String, { nullable: true })
  firstSignedInAt!: string | null;

  @Field()
  inviteExpiresAt!: string;

  // True when the invite was never opened and its link has run out.
  @Field()
  inviteExpired!: boolean;

  @Field(() => String, { nullable: true })
  responseName!: string | null;

  // Why the automatic hire after acceptance failed, if it did.
  @Field(() => String, { nullable: true })
  hireIssue!: string | null;

  @Field(() => String, { nullable: true })
  contractSignedName!: string | null;

  @Field(() => String, { nullable: true })
  deactivatedAt!: string | null;

  @Field(() => String, { nullable: true })
  deactivationReason!: string | null;

  @Field(() => String, { nullable: true })
  salaryLetterUrl!: string | null;

  @Field(() => String, { nullable: true })
  documentsFolderUrl!: string | null;

  // Gmail draft link is HR-only; never expose it on the candidate portal view.
  @Field(() => String, { nullable: true })
  offerDraftUrl!: string | null;

  // The current invite link, while the candidate has not set up their login.
  @Field(() => String, { nullable: true })
  inviteUrl!: string | null;

  @Field()
  automationReady!: boolean;

  // Monthly salary in both currencies, as the workflow's Salary (USD)/(PKR).
  @Field(() => Float, { nullable: true })
  monthlySalaryUsd!: number | null;

  @Field(() => Float, { nullable: true })
  monthlySalaryPkr!: number | null;

  // Whether the HRMS can email the portal invite (email is configured).
  @Field()
  inviteEmailAvailable!: boolean;

  @Field(() => [OnboardingAutomationRunView])
  runs!: OnboardingAutomationRunView[];
}

@ObjectType('PreHireInvite')
export class PreHireInviteView {
  @Field()
  candidateName!: string;

  @Field()
  employerName!: string;

  @Field()
  email!: string;

  @Field()
  alreadySetUp!: boolean;
}

@ObjectType('ExtendedPreHireOffer')
export class ExtendedOfferView {
  @Field()
  validUntil!: string;

  // A fresh invite link, while they have not set up their login yet.
  @Field(() => String, { nullable: true })
  inviteUrl!: string | null;
}

@ObjectType('PreHireFormLink')
export class PreHireFormLinkView {
  @Field()
  token!: string;

  @Field()
  submitted!: boolean;
}

@ObjectType('OnboardingWorkflowClientLink')
export class OnboardingWorkflowClientLinkView {
  // The employer workspace.
  @Field(() => ID)
  organizationId!: string;

  // The id the workflow's "Switch - Client" nodes match for it.
  @Field()
  clientId!: string;

  // How its employee IDs start (PWR for TE-PWR-0013), or null when not set.
  @Field(() => String, { nullable: true })
  employeeIdCode!: string | null;

  @Field(() => Int, { nullable: true })
  nextEmployeeNumber!: number | null;
}

@ObjectType('PreHireInviteEmail')
export class PreHireInviteEmailView {
  @Field()
  sentTo!: string;

  @Field()
  expiresAt!: string;
}

@ObjectType('OnboardingAutomationSettings')
export class OnboardingAutomationSettingsView {
  @Field(() => String, { nullable: true })
  webhookUrl!: string | null;

  @Field(() => [OnboardingWorkflowClientLinkView])
  clientLinks!: OnboardingWorkflowClientLinkView[];

  @Field()
  enabled!: boolean;

  // Whether ONBOARDING_AUTOMATION_SECRET is set on the server. The secret
  // itself never leaves the server.
  @Field()
  secretConfigured!: boolean;

  @Field()
  callbackPath!: string;

  @Field()
  ready!: boolean;
}

// A hire whose contract is made and waiting for HR to review and send it.
@ObjectType('ContractToSend')
export class ContractToSendView {
  @Field(() => ID)
  offerId!: string;

  @Field(() => ID)
  candidateId!: string;

  @Field()
  candidateName!: string;

  // Where HR emails the contract.
  @Field()
  personalEmail!: string;

  @Field()
  jobTitle!: string;

  @Field()
  employerName!: string;

  @Field(() => String, { nullable: true })
  contractUrl!: string | null;
}

const money = (value: string): number => {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? Math.round(parsed * 100) / 100 : 0;
};

// The candidate's own view. The contract only appears once HR has
// reviewed and sent them.
export const toPreHireView = (onboarding: OnboardingCase): PreHireOnboardingView => {
  const monthly = money(onboarding.monthlySalary);
  const contractSent = onboarding.contractSentAt !== null;
  return {
    id: onboarding.id,
    status: onboarding.status,
    candidateName: onboarding.candidateName,
    employerName: onboarding.employerName,
    jobTitle: onboarding.jobTitle,
    annualSalary: Math.round(monthly * 12 * 100) / 100,
    monthlySalary: monthly,
    salaryCurrency: onboarding.salaryCurrency,
    startDate: onboarding.startDate,
    probationDays: onboarding.probationDays,
    noticePeriodDays: onboarding.noticePeriodDays,
    respondedAt: iso(onboarding.respondedAt),
    hasEmployeeRecord: onboarding.employeeId !== null,
    formSubmittedAt: iso(onboarding.formSubmittedAt),
    contractSentAt: iso(onboarding.contractSentAt),
    contractSignedAt: iso(onboarding.contractSignedAt),
    activatedAt: iso(onboarding.activatedAt),
    offerValidUntil: onboarding.inviteExpiresAt.toISOString(),
    employmentBasis: onboarding.employmentBasis,
    partTimeStartDate: onboarding.partTimeStartDate,
    partTimeEndDate: onboarding.partTimeEndDate,
    offerLetterUrl: onboarding.offerLetterUrl,
    contractUrl: contractSent ? onboarding.contractUrl : null,
    ndaUrl: contractSent ? onboarding.ndaUrl : null,
  };
};

export const toRunView = (run: OnboardingAutomationRun): OnboardingAutomationRunView => ({
  id: run.id,
  step: run.step,
  status: run.status,
  documentUrl: run.documentUrl,
  message: run.message,
  createdAt: run.createdAt.toISOString(),
  completedAt: iso(run.completedAt),
});

export const toCaseView = (view: HrOnboardingView): OnboardingCaseView => {
  const { onboarding } = view;
  return {
    ...toPreHireView(onboarding),
    // HR sees the documents as soon as they exist, to review them.
    contractUrl: onboarding.contractUrl,
    ndaUrl: onboarding.ndaUrl,
    offerId: onboarding.offerId,
    offerStatus: view.offerStatus,
    offerSentAt: iso(view.offerSentAt),
    personalEmail: onboarding.personalEmail,
    employeeId: onboarding.employeeId,
    employeeNumber: view.employeeNumber,
    formSubmissionId: onboarding.formSubmissionId,
    firstSignedInAt: iso(onboarding.firstSignedInAt),
    inviteExpiresAt: onboarding.inviteExpiresAt.toISOString(),
    inviteExpired:
      onboarding.status === 'invited' &&
      !onboarding.firstSignedInAt &&
      onboarding.inviteExpiresAt.getTime() <= Date.now(),
    responseName: onboarding.responseName,
    hireIssue: onboarding.hireIssue,
    contractSignedName: onboarding.contractSignedName,
    deactivatedAt: iso(onboarding.deactivatedAt),
    deactivationReason: onboarding.deactivationReason,
    salaryLetterUrl: onboarding.salaryLetterUrl,
    documentsFolderUrl: onboarding.documentsFolderUrl,
    offerDraftUrl: onboarding.offerDraftUrl,
    inviteUrl: view.invite?.url ?? null,
    automationReady: view.automationReady,
    monthlySalaryUsd:
      onboarding.monthlySalaryUsd === null ? null : money(onboarding.monthlySalaryUsd),
    monthlySalaryPkr:
      onboarding.monthlySalaryPkr === null ? null : money(onboarding.monthlySalaryPkr),
    inviteEmailAvailable: view.inviteEmailAvailable,
    runs: view.runs.map(toRunView),
  };
};

export const toInviteView = (invite: InviteDescription): PreHireInviteView => ({ ...invite });

export const toSettingsView = (
  record: OnboardingAutomationSettingsRecord,
): OnboardingAutomationSettingsView => {
  const { clientKeys, employeeIdSeries, ...rest } = record;
  const organizationIds = [
    ...new Set([...Object.keys(clientKeys), ...Object.keys(employeeIdSeries)]),
  ];
  return {
    ...rest,
    clientLinks: organizationIds.map((organizationId) => ({
      organizationId,
      clientId: clientKeys[organizationId] ?? '',
      employeeIdCode: employeeIdSeries[organizationId]?.code ?? null,
      nextEmployeeNumber: employeeIdSeries[organizationId]?.next ?? null,
    })),
  };
};
