import { toId, type LeadId } from '@hrms/shared';
import { Body, Controller, Get, Param, ParseUUIDPipe, Post, UseGuards } from '@nestjs/common';

import { CaptureLeadDto, LeadBookingDto } from './dto/website-lead.dto';
import type { Lead } from './entities/lead.entity';
import { LeadService } from './lead.service';
import { WebsiteLeadsGuard } from './website-leads.guard';

// What the website's booking flow needs to know about a lead. Notes and the
// team's follow-up state stay in the HRMS.
export type WebsiteLead = {
  readonly id: string;
  readonly name: string;
  readonly title: string;
  readonly company: string;
  readonly email: string;
  readonly headcount: string;
  readonly booked: boolean;
  readonly unverified: boolean;
};

const toWebsiteLead = (lead: Lead): WebsiteLead => ({
  id: lead.id,
  name: lead.name,
  title: lead.title,
  company: lead.company,
  email: lead.email,
  headcount: lead.headcount,
  // By the recorded call, not the status: staff may move a booked lead on.
  booked: lead.callStartsAt !== null,
  unverified: lead.status === 'unverified',
});

// /integrations/website/leads — server-to-server, for tethrhq.com's /api/lead
// and /api/book.
@Controller('integrations/website/leads')
@UseGuards(WebsiteLeadsGuard)
export class WebsiteLeadsController {
  constructor(private readonly leads: LeadService) {}

  @Post()
  async capture(@Body() body: CaptureLeadDto): Promise<{ readonly id: string }> {
    const lead = await this.leads.captureLead(body);
    return { id: lead.id };
  }

  @Get(':id')
  async find(@Param('id', ParseUUIDPipe) id: string): Promise<WebsiteLead> {
    return toWebsiteLead(await this.leads.getWebsiteLead(toId<LeadId>(id)));
  }

  @Post(':id/booking')
  async book(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: LeadBookingDto,
  ): Promise<WebsiteLead> {
    const lead = await this.leads.recordBooking(toId<LeadId>(id), {
      ...body,
      meetLink: body.meetLink ?? null,
    });
    return toWebsiteLead(lead);
  }
}
