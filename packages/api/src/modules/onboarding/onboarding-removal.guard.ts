import { toId, type EmployeeId } from '@hrms/shared';
import { Injectable, type OnModuleInit } from '@nestjs/common';
import type { EntityManager } from 'typeorm';

import { RemovalGuards } from '../../core/events/removal-guards.service';
import { TenantContextService } from '../../core/tenancy/tenant-context.service';

import { OnboardingCase } from './entities/onboarding-case.entity';

// A hire who signed their contract has started: their hire is never undone.
// Until then they only had the pre-hire portal, so nothing else of theirs exists.
@Injectable()
export class OnboardingRemovalGuard implements OnModuleInit {
  constructor(
    private readonly guards: RemovalGuards,
    private readonly tenantContext: TenantContextService,
  ) {}

  onModuleInit(): void {
    this.guards.register('employee', 'onboarding.started', (employeeId, manager) =>
      this.check(employeeId, manager),
    );
  }

  private async check(employeeId: string, manager: EntityManager): Promise<string | null> {
    const organizationId = this.tenantContext.getOrganizationId();
    const cases = await manager.find(OnboardingCase, {
      where: { employeeId: toId<EmployeeId>(employeeId), organizationId },
    });
    const started = cases.some(
      (onboarding) => onboarding.contractSignedAt !== null || onboarding.status === 'active',
    );
    return started ? 'They have signed their contract, so they are an employee now.' : null;
  }
}
