import type { UserId } from '@hrms/shared';
import { Column, Entity, Index } from 'typeorm';

import { TenantScopedEntity } from '../../../core/database/entities/tenant-scoped.entity';

// Per-workspace wiring to the external workflow — configuration as data
// (non-negotiable #5). The shared secret is deliberately NOT stored here: it
// lives in the server environment so it never reaches the browser or the DB.
@Entity('onboarding_automation_settings')
@Index(['organizationId'], { unique: true })
export class OnboardingAutomationSettings extends TenantScopedEntity {
  // The workflow's production webhook URL (n8n "Webhook" trigger node).
  @Column({ type: 'text', nullable: true })
  webhookUrl!: string | null;

  @Column({ type: 'boolean', default: false })
  enabled!: boolean;

  // Employer workspace id → the client id the workflow's "Switch - Client"
  // nodes route on (they used to match the Notion Clients page id). A hire
  // whose employer has no entry is stopped in the HRMS with a clear message,
  // because the workflow would otherwise stop silently.
  @Column({ type: 'jsonb', default: () => "'{}'" })
  clientKeys!: Record<string, string>;

  // Employer workspace id → how its employee IDs are made: `TE-<code>-<number>`,
  // for example TE-PWR-0013. `next` is the first number to use when the
  // workspace has none of its own yet (so numbering carries on from the old
  // Notion sheet); after that the next one is one above the highest in use.
  @Column({ type: 'jsonb', default: () => "'{}'" })
  employeeIdSeries!: Record<string, { code: string; next: number }>;

  @Column({ type: 'uuid', nullable: true })
  updatedByUserId!: UserId | null;
}
