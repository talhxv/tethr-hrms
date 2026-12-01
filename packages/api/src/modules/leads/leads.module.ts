import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';

import { AuthzModule } from '../../core/authz/authz.module';
import { provideTenantScopedRepository } from '../../core/tenancy/tenant-repository.provider';

import { LeadAlertsConsumer } from './consumers/lead-alerts.consumer';
import { Lead } from './entities/lead.entity';
import { LeadResolver } from './lead.resolver';
import { LeadService } from './lead.service';
import { LEAD_REPOSITORY } from './lead.tokens';
import { WebsiteLeadsController } from './website-leads.controller';
import { WebsiteLeadsGuard } from './website-leads.guard';

@Module({
  imports: [TypeOrmModule.forFeature([Lead]), AuthzModule],
  controllers: [WebsiteLeadsController],
  providers: [
    LeadService,
    LeadResolver,
    LeadAlertsConsumer,
    WebsiteLeadsGuard,
    provideTenantScopedRepository(LEAD_REPOSITORY, Lead),
  ],
})
export class LeadsModule {}
