import { Controller, Get, Header } from '@nestjs/common';

import { FormTokenService } from '../../core/auth/form-token.service';

import { AtsService } from './ats.service';
import { toCareersJob, type CareersJob } from './careers-feed.mapper';

// GET /public/job-postings — the careers feed tethrhq.com reads. No login: it
// lists only live postings in Tethr's workspace that are switched on for the
// website, and only their advertised content. A role with its own apply link
// carries that; every other role carries a freshly minted apply path (the HRMS
// application form, relative to the web app), so a link the site shows never
// outlives the form token's lifetime by much.
@Controller('public/job-postings')
export class CareersFeedController {
  constructor(
    private readonly ats: AtsService,
    private readonly formTokens: FormTokenService,
  ) {}

  @Get()
  @Header('Cache-Control', 'public, max-age=60')
  async list(): Promise<{ readonly jobs: readonly CareersJob[] }> {
    const { postings, formId, organizationId } = await this.ats.listWebsitePostings();
    return {
      jobs: postings.map((posting) =>
        toCareersJob(
          posting,
          formId
            ? `/apply/${this.formTokens.mint({ formId, organizationId, refId: posting.id })}`
            : null,
        ),
      ),
    };
  }
}
