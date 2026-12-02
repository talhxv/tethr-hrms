import { toId, type LeadId, type LeadStatus } from '@hrms/shared';
import { UseGuards } from '@nestjs/common';
import { Args, Mutation, Query, Resolver } from '@nestjs/graphql';

import { PERMISSIONS } from '../../core/authz/permissions';
import { PermissionsGuard } from '../../core/authz/permissions.guard';
import { RequirePermissions } from '../../core/authz/require-permissions.decorator';

import { LeadView, UpdateLeadInput } from './dto/lead.graphql';
import type { Lead } from './entities/lead.entity';
import { LeadService } from './lead.service';

const toLeadView = (lead: Lead): LeadView => ({
  id: lead.id,
  name: lead.name,
  title: lead.title,
  company: lead.company,
  email: lead.email,
  challenge: lead.challenge,
  headcount: lead.headcount,
  timeline: lead.timeline,
  status: lead.status,
  notes: lead.notes,
  callStartsAt: lead.callStartsAt?.toISOString() ?? null,
  callEndsAt: lead.callEndsAt?.toISOString() ?? null,
  meetingLink: lead.meetingLink,
  createdAt: lead.createdAt.toISOString(),
});

// Tethr admin and HR only; the service also checks the caller is in the Tethr
// workspace.
@Resolver(() => LeadView)
export class LeadResolver {
  constructor(private readonly leads: LeadService) {}

  @Query(() => [LeadView])
  @UseGuards(PermissionsGuard)
  @RequirePermissions(PERMISSIONS.leadRead)
  async websiteLeads(): Promise<LeadView[]> {
    return (await this.leads.listLeads()).map(toLeadView);
  }

  @Mutation(() => LeadView)
  @UseGuards(PermissionsGuard)
  @RequirePermissions(PERMISSIONS.leadManage)
  async updateWebsiteLead(@Args('input') input: UpdateLeadInput): Promise<LeadView> {
    const lead = await this.leads.updateLead(toId<LeadId>(input.leadId), {
      status: (input.status ?? undefined) as LeadStatus | undefined,
      notes: input.notes,
    });
    return toLeadView(lead);
  }
}
