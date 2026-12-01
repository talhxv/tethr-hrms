import type { LeadId, OrganizationId } from '@hrms/shared';
import type { ExecutionContext } from '@nestjs/common';
import type { DataSource } from 'typeorm';

import type { AuditService } from '../../core/audit/audit.service';
import type { ConfigService } from '../../core/config/config.service';
import type { DomainEventPublisher } from '../../core/events/domain-event-publisher.service';
import { renderSlack } from '../../core/notifications/notification.templates';
import type { PlatformScopeService } from '../../core/tenancy/platform-scope.service';
import type { TenantContextService } from '../../core/tenancy/tenant-context.service';
import type { TenantScopedRepository } from '../../core/tenancy/tenant-scoped.repository';

import type { Lead } from './entities/lead.entity';
import { LeadService, type CaptureLeadData } from './lead.service';
import { WebsiteLeadsGuard } from './website-leads.guard';

const TETHR = 'tethr-org' as OrganizationId;
const LEAD_ID = 'lead-1' as LeadId;

const enquiry: CaptureLeadData = {
  name: 'Alex Morgan',
  title: 'Founder',
  company: 'Example Co',
  email: 'alex@example.com',
  challenge: 'Hiring takes too long',
  headcount: '2-5',
  timeline: 'ASAP',
  verified: true,
};

const booking = {
  start: '2030-01-07T09:00:00.000Z',
  end: '2030-01-07T09:30:00.000Z',
  meetLink: 'https://meet.google.com/abc-defg-hij',
  eventId: 'event-1',
};

const buildService = (stored: Partial<Lead> | null = null) => {
  const saved: Partial<Lead>[] = [];
  const manager = {
    create: jest.fn((_entity: unknown, value: Partial<Lead>) => value),
    save: jest.fn((value: Partial<Lead>) => {
      saved.push({ ...value });
      return Promise.resolve({ id: LEAD_ID, ...value });
    }),
  };
  const leads = {
    findOne: jest.fn().mockResolvedValue(stored),
    find: jest.fn().mockResolvedValue([]),
    save: jest.fn((value: Partial<Lead>) => Promise.resolve(value)),
  } as unknown as TenantScopedRepository<Lead>;
  const publisher = { publishWithin: jest.fn().mockResolvedValue(undefined) };
  const platformScope = {
    assertOperator: jest.fn().mockResolvedValue(undefined),
    resolveTethrOrganizationId: jest.fn().mockResolvedValue(TETHR),
  };
  const service = new LeadService(
    leads,
    { transaction: (work: (m: typeof manager) => unknown) => work(manager) } as unknown as DataSource,
    publisher as unknown as DomainEventPublisher,
    {
      getOrganizationId: () => TETHR,
      run: (_context: unknown, work: () => unknown) => work(),
    } as unknown as TenantContextService,
    platformScope as unknown as PlatformScopeService,
    { record: jest.fn() } as unknown as AuditService,
  );
  return { service, saved, publisher, platformScope };
};

describe('LeadService', () => {
  it('saves a website lead in the Tethr workspace and announces it', async () => {
    const { service, saved, publisher } = buildService();
    await service.captureLead(enquiry);
    expect(saved[0]).toMatchObject({ organizationId: TETHR, status: 'new', company: 'Example Co' });
    expect(saved[0]).not.toHaveProperty('verified');
    expect(publisher.publishWithin).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ name: 'lead.captured' }),
    );
  });

  it('keeps a lead that failed the captcha as unverified', async () => {
    const { service, saved } = buildService();
    await service.captureLead({ ...enquiry, verified: false });
    expect(saved[0]).toMatchObject({ status: 'unverified' });
  });

  it('records a booked call once, however often it is repeated', async () => {
    const first = buildService({ id: LEAD_ID, status: 'new', calendarEventId: null });
    await first.service.recordBooking(LEAD_ID, booking);
    expect(first.saved[0]).toMatchObject({ status: 'callBooked', meetingLink: booking.meetLink });
    expect(first.publisher.publishWithin).toHaveBeenCalledTimes(1);

    const repeat = buildService({ id: LEAD_ID, status: 'contacted', calendarEventId: 'event-1' });
    await repeat.service.recordBooking(LEAD_ID, booking);
    expect(repeat.saved).toHaveLength(0);
    expect(repeat.publisher.publishWithin).not.toHaveBeenCalled();
  });

  it('changes only what staff send, clearing blank notes', async () => {
    const { service, platformScope } = buildService({
      id: LEAD_ID,
      status: 'new',
      notes: 'Old note',
    });
    await expect(service.updateLead(LEAD_ID, { status: 'contacted' })).resolves.toMatchObject({
      status: 'contacted',
      notes: 'Old note',
    });
    await expect(service.updateLead(LEAD_ID, { notes: '  ' })).resolves.toMatchObject({
      notes: null,
    });
    expect(platformScope.assertOperator).toHaveBeenCalledWith('lead:manage');
  });

  it('reports a lead it does not hold', async () => {
    const { service } = buildService(null);
    await expect(service.getWebsiteLead(LEAD_ID)).rejects.toThrow('Lead not found');
  });
});

describe('WebsiteLeadsGuard', () => {
  const secret = 'a-website-secret-of-at-least-32-characters';
  const check = (configured: string | undefined, authorization?: string) =>
    new WebsiteLeadsGuard({ get: () => configured } as unknown as ConfigService).canActivate({
      switchToHttp: () => ({ getRequest: () => ({ headers: { authorization } }) }),
    } as unknown as ExecutionContext);

  it('admits the website secret only', () => {
    expect(check(secret, `Bearer ${secret}`)).toBe(true);
    expect(() => check(secret, 'Bearer wrong')).toThrow('Authentication required');
    expect(() => check(secret)).toThrow('Authentication required');
  });

  it('admits nobody while no secret is configured', () => {
    expect(() => check(undefined, 'Bearer undefined')).toThrow('Authentication required');
  });
});

describe('lead alerts', () => {
  it('escapes what a visitor typed before it reaches Slack', () => {
    const message = renderSlack('leadCaptured', {
      ...enquiry,
      company: '<!channel> & co',
      leadUrl: 'https://app.example.com/leads?lead=1',
    });
    expect(message).toContain('&lt;!channel&gt; &amp; co');
    expect(message).not.toContain('<!channel>');
  });
});
