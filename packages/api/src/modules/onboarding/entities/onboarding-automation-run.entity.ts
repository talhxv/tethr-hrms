import type {
  OnboardingAutomationRunStatus,
  OnboardingAutomationStep,
  UserId,
} from '@hrms/shared';
import { Column, Entity, Index } from 'typeorm';

import { TenantScopedEntity } from '../../../core/database/entities/tenant-scoped.entity';

// One document step handed to the workflow (n8n) for a case: what was asked,
// whether the workflow took it, and what it reported back. Kept next to the
// case, in the employer's workspace.
@Entity('onboarding_automation_runs')
@Index(['organizationId', 'caseId', 'createdAt'])
export class OnboardingAutomationRun extends TenantScopedEntity {
  @Column({ type: 'uuid' })
  caseId!: string;

  @Column({ type: 'varchar', length: 24 })
  step!: OnboardingAutomationStep;

  @Column({ type: 'varchar', length: 16, default: 'queued' })
  status!: OnboardingAutomationRunStatus;

  @Column({ type: 'uuid', nullable: true })
  triggeredByUserId!: UserId | null;

  @Column({ type: 'timestamptz', nullable: true })
  deliveredAt!: Date | null;

  @Column({ type: 'timestamptz', nullable: true })
  completedAt!: Date | null;

  // HTTP status the webhook answered with (null when it never answered).
  @Column({ type: 'int', nullable: true })
  responseStatus!: number | null;

  // The document the step produced, if the workflow reported one.
  @Column({ type: 'text', nullable: true })
  documentUrl!: string | null;

  // Plain-language outcome or error, shown to HR as-is.
  @Column({ type: 'text', nullable: true })
  message!: string | null;
}
