import { toId, type OrganizationId } from '@hrms/shared';
import type { EntityManager } from 'typeorm';

import type { EventBus } from '../../../core/events/event-bus.service';
import type { IdempotencyService } from '../../../core/events/idempotency.service';
import { RemovalGuards } from '../../../core/events/removal-guards.service';
import type { TenantContextService } from '../../../core/tenancy/tenant-context.service';

import { BillingRemoval } from './billing-removal';
import { InvoiceLine } from './entities/invoice-line.entity';
import { PayrollCostSnapshot } from './entities/payroll-cost-snapshot.entity';

const ORG = toId<OrganizationId>('org-1');
const EMPLOYEE = 'emp-1';

const buildGuards = (counts: { invoiceLines: number; snapshots: number }) => {
  const tenantContext = {
    getOrganizationId: jest.fn().mockReturnValue(ORG),
  } as unknown as TenantContextService;
  const guards = new RemovalGuards(tenantContext);
  const removal = new BillingRemoval(
    guards,
    { register: jest.fn() } as unknown as EventBus,
    {} as IdempotencyService,
    tenantContext,
  );
  removal.onModuleInit();

  const query = {
    where: jest.fn().mockReturnThis(),
    andWhere: jest.fn().mockReturnThis(),
    getCount: jest.fn().mockResolvedValue(counts.snapshots),
  };
  const manager = {
    count: jest.fn((entity: unknown) => {
      if (entity === InvoiceLine) return Promise.resolve(counts.invoiceLines);
      // The snapshot has no employeeId column, so a column count would fail.
      return Promise.reject(new Error('Unexpected count'));
    }),
    createQueryBuilder: jest.fn().mockReturnValue(query),
  } as unknown as EntityManager;
  return { guards, manager, query };
};

describe('BillingRemoval guards', () => {
  it('lets an unbilled hire go', async () => {
    const { guards, manager } = buildGuards({ invoiceLines: 0, snapshots: 0 });

    await expect(guards.reasons('employee', EMPLOYEE, manager)).resolves.toEqual([]);
  });

  it('looks for the employee inside the cost snapshot JSON, not a column', async () => {
    const { guards, manager, query } = buildGuards({ invoiceLines: 0, snapshots: 1 });

    await expect(guards.reasons('employee', EMPLOYEE, manager)).resolves.toEqual([
      'Their payroll cost is recorded for billing.',
    ]);
    expect(manager.count).not.toHaveBeenCalledWith(PayrollCostSnapshot, expect.anything());
    expect(manager.createQueryBuilder).toHaveBeenCalledWith(PayrollCostSnapshot, 'snapshot');
    expect(query.where).toHaveBeenCalledWith('snapshot.organizationId = :organizationId', {
      organizationId: ORG,
    });
    expect(query.andWhere).toHaveBeenCalledWith(
      'snapshot.employeeCosts @> CAST(:match AS jsonb)',
      { match: JSON.stringify([{ employeeId: EMPLOYEE }]) },
    );
  });

  it('keeps someone who appears on an invoice', async () => {
    const { guards, manager } = buildGuards({ invoiceLines: 2, snapshots: 0 });

    await expect(guards.reasons('employee', EMPLOYEE, manager)).resolves.toEqual([
      'They appear on an invoice.',
    ]);
  });
});
