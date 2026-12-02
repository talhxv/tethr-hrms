import {
  LEAD_NOTES_MAX_LENGTH,
  LEAD_STATUSES,
  toId,
  type LeadId,
  type LeadStatus,
} from '@hrms/shared';
import { Inject, Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, type FindOptionsWhere } from 'typeorm';

import { NotFoundError, ValidationFailedError } from '../../common/errors';
import { AuditService } from '../../core/audit/audit.service';
import { PERMISSIONS } from '../../core/authz/permissions';
import { DomainEventPublisher } from '../../core/events/domain-event-publisher.service';
import { PlatformScopeService } from '../../core/tenancy/platform-scope.service';
import { TenantContextService } from '../../core/tenancy/tenant-context.service';
import { TenantScopedRepository } from '../../core/tenancy/tenant-scoped.repository';

import { Lead } from './entities/lead.entity';
import { LEAD_REPOSITORY } from './lead.tokens';

export type CaptureLeadData = {
  readonly name: string;
  readonly title: string;
  readonly company: string;
  readonly email: string;
  readonly challenge: string;
  readonly headcount: string;
  readonly timeline: string;
  readonly verified: boolean;
};

export type LeadBookingData = {
  readonly start: string;
  readonly end: string;
  readonly meetLink: string | null;
  readonly eventId: string;
};

export type LeadChanges = {
  readonly status?: LeadStatus;
  readonly notes?: string | null;
};

// Website leads live in Tethr's workspace. Two kinds of caller: the website
// server (no user; the controller's guard checks its secret, and this service
// establishes Tethr's tenant itself) and Tethr staff, who must pass the
// platform operator check.
@Injectable()
export class LeadService {
  constructor(
    @Inject(LEAD_REPOSITORY) private readonly leads: TenantScopedRepository<Lead>,
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly publisher: DomainEventPublisher,
    private readonly tenantContext: TenantContextService,
    private readonly platformScope: PlatformScopeService,
    private readonly audit: AuditService,
  ) {}

  // --- Website ------------------------------------------------------------------

  captureLead(data: CaptureLeadData): Promise<Lead> {
    return this.inTethrWorkspace(() =>
      this.dataSource.transaction(async (manager) => {
        const { verified, ...contact } = data;
        const lead = await manager.save(
          manager.create(Lead, {
            ...contact,
            organizationId: this.tenantContext.getOrganizationId(),
            status: verified ? 'new' : 'unverified',
          }),
        );
        await this.publisher.publishWithin(manager, {
          name: 'lead.captured',
          payload: { ...contact, verified, leadId: toId<LeadId>(lead.id) },
        });
        return lead;
      }),
    );
  }

  getWebsiteLead(id: LeadId): Promise<Lead> {
    return this.inTethrWorkspace(() => this.requireLead(id));
  }

  // Safe to repeat: the website retries a failed update, and the same calendar
  // event recorded twice changes nothing and announces nothing.
  recordBooking(id: LeadId, booking: LeadBookingData): Promise<Lead> {
    return this.inTethrWorkspace(async () => {
      const lead = await this.requireLead(id);
      if (lead.calendarEventId === booking.eventId) {
        return lead;
      }
      return this.dataSource.transaction(async (manager) => {
        const saved = await manager.save(
          Object.assign(lead, {
            status: 'callBooked' satisfies LeadStatus,
            callStartsAt: new Date(booking.start),
            callEndsAt: new Date(booking.end),
            meetingLink: booking.meetLink,
            calendarEventId: booking.eventId,
          }),
        );
        await this.publisher.publishWithin(manager, {
          name: 'lead.booked',
          payload: {
            leadId: toId<LeadId>(saved.id),
            name: saved.name,
            company: saved.company,
            callStartsAt: booking.start,
            meetingLink: booking.meetLink,
          },
        });
        return saved;
      });
    });
  }

  // --- Tethr staff --------------------------------------------------------------

  async listLeads(): Promise<Lead[]> {
    await this.platformScope.assertOperator(PERMISSIONS.leadRead);
    return this.leads.find({ order: { createdAt: 'DESC' } });
  }

  // Only the fields sent are changed; blank notes clear them.
  async updateLead(id: LeadId, changes: LeadChanges): Promise<Lead> {
    await this.platformScope.assertOperator(PERMISSIONS.leadManage);
    const lead = await this.requireLead(id);
    const before = { status: lead.status };
    if (changes.status !== undefined) {
      if (!LEAD_STATUSES.includes(changes.status)) {
        throw new ValidationFailedError('Unknown lead status', { status: changes.status });
      }
      lead.status = changes.status;
    }
    if (changes.notes !== undefined) {
      const notes = changes.notes?.trim() ?? '';
      if (notes.length > LEAD_NOTES_MAX_LENGTH) {
        throw new ValidationFailedError(
          `Keep notes to ${LEAD_NOTES_MAX_LENGTH} characters or fewer`,
        );
      }
      lead.notes = notes === '' ? null : notes;
    }
    const saved = await this.leads.save(lead);
    await this.audit.record({
      action: 'update',
      resourceType: 'website_lead',
      resourceId: saved.id,
      before,
      after: { status: saved.status, notesChanged: changes.notes !== undefined },
    });
    return saved;
  }

  private async requireLead(id: LeadId): Promise<Lead> {
    const lead = await this.leads.findOne({ where: { id } as FindOptionsWhere<Lead> });
    if (!lead) {
      throw new NotFoundError('Lead not found', { id });
    }
    return lead;
  }

  private async inTethrWorkspace<TResult>(work: () => Promise<TResult>): Promise<TResult> {
    const organizationId = await this.platformScope.resolveTethrOrganizationId();
    return this.tenantContext.run({ organizationId, userId: null }, work);
  }
}
