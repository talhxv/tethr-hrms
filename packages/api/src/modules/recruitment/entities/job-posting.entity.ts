import type { JobEmploymentType, JobSalaryPeriod } from '@hrms/shared';
import { Column, Entity, Index } from 'typeorm';

import { TenantScopedEntity } from '../../../core/database/entities/tenant-scoped.entity';

// A published opening in Tethr's workspace. It comes from one of two places:
// a client's hiring request (published from the request), or posted directly
// by Tethr HR. A direct posting has no `sourceHiringRequestId`.
// `sourceOrganizationId` is the workspace the hire lands in: the client for a
// request (it is also the back-edge for the client's narrow projection), and
// Tethr or a chosen client for a direct posting. Cross-tenant references are by
// id only. "Live" is derived (`isPublished` + `closesOn`), so no scheduler is
// needed to close postings.
@Entity('job_postings')
@Index(['organizationId', 'slug'], { unique: true })
export class JobPosting extends TenantScopedEntity {
  @Column({ type: 'uuid', nullable: true })
  sourceHiringRequestId!: string | null;

  @Column({ type: 'uuid' })
  sourceOrganizationId!: string;

  @Column({ type: 'varchar', length: 200 })
  title!: string;

  @Column({ type: 'varchar', length: 220 })
  slug!: string;

  @Column({ type: 'text', nullable: true })
  description!: string | null;

  // The careers-page fields. They mirror what tethrhq.com renders for a role:
  // a short tagline, the intro (`description`), two bullet lists and a note.
  @Column({ type: 'varchar', length: 160, nullable: true })
  tagline!: string | null;

  @Column({ type: 'jsonb', default: () => "'[]'" })
  responsibilities!: string[];

  @Column({ type: 'jsonb', default: () => "'[]'" })
  requirements!: string[];

  @Column({ type: 'varchar', length: 500, nullable: true })
  note!: string | null;

  @Column({ type: 'varchar', length: 20, nullable: true })
  employmentType!: JobEmploymentType | null;

  @Column({ type: 'varchar', length: 120, nullable: true })
  location!: string | null;

  // The team or client the role sits with, shown as the role's department.
  @Column({ type: 'varchar', length: 120, nullable: true })
  department!: string | null;

  @Column({ type: 'numeric', precision: 14, scale: 2, nullable: true })
  salaryMin!: string | null;

  @Column({ type: 'numeric', precision: 14, scale: 2, nullable: true })
  salaryMax!: string | null;

  @Column({ type: 'varchar', length: 3, nullable: true })
  salaryCurrency!: string | null;

  @Column({ type: 'varchar', length: 10, nullable: true })
  salaryPeriod!: JobSalaryPeriod | null;

  // Two separate flags on purpose: "is it live" is independent of "what do we
  // disclose".
  @Column({ type: 'boolean', default: false })
  isPublished!: boolean;

  @Column({ type: 'boolean', default: true })
  publishSalaryRange!: boolean;

  // Whether a live posting appears on the tethrhq.com careers page. Off for
  // request-born postings (their link is shared by hand), on by default for a
  // direct posting.
  @Column({ type: 'boolean', default: false })
  listedOnWebsite!: boolean;

  // An outside application form that replaces the HRMS one. Applications sent
  // there do not reach the HRMS. Null means applicants use the HRMS form.
  @Column({ type: 'varchar', length: 1000, nullable: true })
  applyUrl!: string | null;

  @Column({ type: 'timestamptz', nullable: true })
  postedAt!: Date | null;

  @Column({ type: 'date', nullable: true })
  closesOn!: string | null;
}
