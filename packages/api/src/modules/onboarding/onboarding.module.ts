import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';

import { AuthModule } from '../../core/auth/auth.module';
import { AuthzModule } from '../../core/authz/authz.module';
import { provideTenantScopedRepository } from '../../core/tenancy/tenant-repository.provider';
import { EmployeeModule } from '../employee';
import { FormsModule } from '../forms/forms.module';
import { OrganizationModule } from '../organization/organization.module';
import { RecruitmentModule } from '../recruitment/recruitment.module';

import { OnboardingConsumers } from './consumers/onboarding.consumers';
import { OnboardingAutomationRun } from './entities/onboarding-automation-run.entity';
import { OnboardingAutomationSettings } from './entities/onboarding-automation-settings.entity';
import { OnboardingCase } from './entities/onboarding-case.entity';
import { OnboardingAutomationController } from './onboarding-automation.controller';
import { OnboardingAutomationDispatcher } from './onboarding-automation.dispatcher';
import { OnboardingAutomationService } from './onboarding-automation.service';
import { OnboardingRemovalGuard } from './onboarding-removal.guard';
import { OnboardingResolver } from './onboarding.resolver';
import {
  ONBOARDING_AUTOMATION_RUN_REPOSITORY,
  ONBOARDING_AUTOMATION_SETTINGS_REPOSITORY,
  ONBOARDING_CASE_REPOSITORY,
} from './onboarding.tokens';
import { PreHireInviteService } from './pre-hire-invite.service';
import { PreHireOnboardingService } from './pre-hire-onboarding.service';

// Pre-hire onboarding: from "offer sent" to "active employee" — the candidate's
// restricted portal, the n8n document steps, and HR's controls on the hiring
// board. Owns its three tables; reaches offers, forms, employees, workspaces
// and logins only through their published services.
@Module({
  imports: [
    TypeOrmModule.forFeature([OnboardingCase, OnboardingAutomationRun, OnboardingAutomationSettings]),
    AuthModule,
    AuthzModule,
    EmployeeModule,
    FormsModule,
    OrganizationModule,
    RecruitmentModule,
  ],
  controllers: [OnboardingAutomationController],
  providers: [
    PreHireOnboardingService,
    OnboardingAutomationService,
    OnboardingAutomationDispatcher,
    PreHireInviteService,
    OnboardingResolver,
    OnboardingConsumers,
    OnboardingRemovalGuard,
    provideTenantScopedRepository(ONBOARDING_CASE_REPOSITORY, OnboardingCase),
    provideTenantScopedRepository(ONBOARDING_AUTOMATION_RUN_REPOSITORY, OnboardingAutomationRun),
    provideTenantScopedRepository(ONBOARDING_AUTOMATION_SETTINGS_REPOSITORY, OnboardingAutomationSettings),
  ],
  exports: [PreHireOnboardingService],
})
export class OnboardingModule {}
