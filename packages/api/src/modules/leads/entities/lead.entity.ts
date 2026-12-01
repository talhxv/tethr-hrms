import type { LeadStatus } from '@hrms/shared';
import { Column, Entity, Index } from 'typeorm';

import { TenantScopedEntity } from '../../../core/database/entities/tenant-scoped.entity';

// A "Book a call" enquiry from tethrhq.com, held in Tethr's workspace. The
// contact fields are what the visitor typed. The call fields are filled when
// they pick a time; the calendar itself belongs to the website's booking flow.
@Entity('website_leads')
@Index(['organizationId', 'createdAt'])
export class Lead extends TenantScopedEntity {
  @Column({ type: 'varchar', length: 120 })
  name!: string;

  @Column({ type: 'varchar', length: 120 })
  title!: string;

  @Column({ type: 'varchar', length: 160 })
  company!: string;

  @Column({ type: 'varchar', length: 254 })
  email!: string;

  // The form's choices live on the website, so they are stored as text.
  @Column({ type: 'varchar', length: 160 })
  challenge!: string;

  @Column({ type: 'varchar', length: 40 })
  headcount!: string;

  @Column({ type: 'varchar', length: 40 })
  timeline!: string;

  @Column({ type: 'varchar', length: 20 })
  status!: LeadStatus;

  @Column({ type: 'text', nullable: true })
  notes!: string | null;

  @Column({ type: 'timestamptz', nullable: true })
  callStartsAt!: Date | null;

  @Column({ type: 'timestamptz', nullable: true })
  callEndsAt!: Date | null;

  @Column({ type: 'varchar', length: 500, nullable: true })
  meetingLink!: string | null;

  @Column({ type: 'varchar', length: 200, nullable: true })
  calendarEventId!: string | null;
}
