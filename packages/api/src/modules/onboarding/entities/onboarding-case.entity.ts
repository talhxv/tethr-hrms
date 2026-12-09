import type {
  EmployeeId,
  EmploymentBasis,
  OnboardingCaseStatus,
  OrganizationId,
  UserId,
} from '@hrms/shared';
import { Column, Entity, Index } from 'typeorm';

import { TenantScopedEntity } from '../../../core/database/entities/tenant-scoped.entity';

// One hire's path from "offer sent" to "active employee", kept in the EMPLOYER's
// workspace — the same workspace as their pre-hire login and, after acceptance,
// their employee record. The offer lives in the hiring (Tethr) workspace and is
// referenced by id only (non-negotiable #2); its terms are SNAPSHOTTED here
// because what the person accepted is a legal record (non-negotiable #3).
@Entity('onboarding_cases')
@Index(['organizationId', 'offerId'], { unique: true })
export class OnboardingCase extends TenantScopedEntity {
  // --- References (ids only) ---
  @Column({ type: 'uuid' })
  offerId!: string;

  @Column({ type: 'uuid' })
  applicationId!: string;

  // The workspace the offer lives in (Tethr's), and who sent it — the hire is
  // settled on that person's behalf when the candidate answers in the portal.
  @Column({ type: 'uuid' })
  hiringOrganizationId!: OrganizationId;

  @Column({ type: 'uuid' })
  issuedByUserId!: UserId;

  // The pre-hire login (created with the case) and, once accepted, the record.
  @Column({ type: 'uuid', nullable: true })
  userId!: UserId | null;

  @Column({ type: 'uuid', nullable: true })
  employeeId!: EmployeeId | null;

  // --- Offer snapshot ---
  @Column({ type: 'varchar', length: 200 })
  candidateName!: string;

  @Column({ type: 'varchar', length: 320 })
  personalEmail!: string;

  @Column({ type: 'varchar', length: 200 })
  jobTitle!: string;

  @Column({ type: 'varchar', length: 200 })
  employerName!: string;

  // The monthly base salary in salaryCurrency, as offered.
  @Column({ type: 'numeric', precision: 14, scale: 2 })
  monthlySalary!: string;

  @Column({ type: 'varchar', length: 3 })
  salaryCurrency!: string;

  @Column({ type: 'date' })
  startDate!: string;

  @Column({ type: 'int', nullable: true })
  probationDays!: number | null;

  @Column({ type: 'int', nullable: true })
  noticePeriodDays!: number | null;

  // Monthly salary in both currencies, as the onboarding workflow's "Salary
  // (USD)" / "Salary (PKR)": its salary calculation and letters need both.
  // One comes from the offer's own amount, the other from its stated
  // equivalent; HR can correct either before running a step.
  @Column({ type: 'numeric', precision: 14, scale: 2, nullable: true })
  monthlySalaryUsd!: string | null;

  @Column({ type: 'numeric', precision: 14, scale: 2, nullable: true })
  monthlySalaryPkr!: string | null;

  @Column({ type: 'varchar', length: 16, default: 'fullTime' })
  employmentBasis!: EmploymentBasis;

  @Column({ type: 'date', nullable: true })
  partTimeStartDate!: string | null;

  @Column({ type: 'date', nullable: true })
  partTimeEndDate!: string | null;

  // --- Progress ---
  @Column({ type: 'varchar', length: 16, default: 'invited' })
  status!: OnboardingCaseStatus;

  // The current invite link's nonce, and how long the offer stands: the
  // invite link and the offer both expire at inviteExpiresAt (the letter's
  // "valid until"). An unanswered offer dies with it; HR can extend it, which
  // also retires the previous link.
  @Column({ type: 'varchar', length: 64 })
  inviteNonce!: string;

  @Column({ type: 'timestamptz' })
  inviteExpiresAt!: Date;

  @Column({ type: 'timestamptz', nullable: true })
  firstSignedInAt!: Date | null;

  // Accept/decline in the portal: when, and the full name typed as signature.
  @Column({ type: 'timestamptz', nullable: true })
  respondedAt!: Date | null;

  @Column({ type: 'varchar', length: 200, nullable: true })
  responseName!: string | null;

  // Why the hire could not be completed automatically after acceptance (e.g.
  // the hiring request is not open), for HR to fix and finish by hand.
  @Column({ type: 'text', nullable: true })
  hireIssue!: string | null;

  @Column({ type: 'timestamptz', nullable: true })
  formSubmittedAt!: Date | null;

  @Column({ type: 'uuid', nullable: true })
  formSubmissionId!: string | null;

  // The onboarding-form link minted for this hire (reused until it expires).
  @Column({ type: 'varchar', length: 64, nullable: true })
  formLinkSlug!: string | null;

  @Column({ type: 'timestamptz', nullable: true })
  formLinkExpiresAt!: Date | null;

  // When HR emailed the contract after reviewing it. Until then the candidate
  // cannot see or sign it; new documents clear it, so they are sent again.
  @Column({ type: 'timestamptz', nullable: true })
  contractSentAt!: Date | null;

  @Column({ type: 'timestamptz', nullable: true })
  contractSignedAt!: Date | null;

  @Column({ type: 'varchar', length: 200, nullable: true })
  contractSignedName!: string | null;

  @Column({ type: 'timestamptz', nullable: true })
  activatedAt!: Date | null;

  @Column({ type: 'timestamptz', nullable: true })
  deactivatedAt!: Date | null;

  @Column({ type: 'varchar', length: 300, nullable: true })
  deactivationReason!: string | null;

  // --- Documents (produced by the workflow, or added by HR) ---
  @Column({ type: 'text', nullable: true })
  offerLetterUrl!: string | null;

  // Deep link to the Gmail draft HR reviews and sends. Kept separately from
  // offerLetterUrl, which is the generated document itself.
  @Column({ type: 'text', nullable: true })
  offerDraftUrl!: string | null;

  @Column({ type: 'text', nullable: true })
  contractUrl!: string | null;

  @Column({ type: 'text', nullable: true })
  ndaUrl!: string | null;

  @Column({ type: 'text', nullable: true })
  salaryLetterUrl!: string | null;

  @Column({ type: 'text', nullable: true })
  documentsFolderUrl!: string | null;
}
