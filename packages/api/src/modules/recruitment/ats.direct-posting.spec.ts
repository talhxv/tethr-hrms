import { toId, type OrganizationId } from '@hrms/shared';
import type { DataSource } from 'typeorm';

import { ForbiddenError } from '../../common/errors';
import type { AuditService } from '../../core/audit/audit.service';
import type { MessageQueueService } from '../../core/queue/message-queue.service';
import type { PlatformScopeService } from '../../core/tenancy/platform-scope.service';
import type { TenantContextService } from '../../core/tenancy/tenant-context.service';
import type { TenantScopedRepository } from '../../core/tenancy/tenant-scoped.repository';
import type { FormsService } from '../forms/forms.service';

import { AtsService, type JobPostingContent } from './ats.service';
import type { JobPosting } from './entities/job-posting.entity';

const TETHR = toId<OrganizationId>('tethr-org');
const CLIENT = toId<OrganizationId>('client-org');

const content: JobPostingContent = {
  title: '  Senior developer ',
  description: 'Build the platform.',
  tagline: 'Systems built right.',
  responsibilities: ['Ship features', '  ', 'Review code'],
  requirements: ['5 years of TypeScript'],
  note: null,
  employmentType: 'fullTime',
  location: 'Remote',
  department: 'Engineering',
  salaryMin: 1000,
  salaryMax: 1500,
  salaryCurrency: 'usd',
  salaryPeriod: 'month',
  publishSalaryRange: true,
  listedOnWebsite: true,
  closesOn: null,
  applyUrl: null,
};

const buildService = (options: {
  readonly existingSlugs?: readonly string[];
  readonly stored?: readonly Partial<JobPosting>[];
  readonly operatorError?: Error;
} = {}) => {
  const saved: Partial<JobPosting>[] = [];
  const postings = {
    findOne: jest.fn(({ where }: { where: { slug?: string } }) =>
      Promise.resolve(
        where.slug && options.existingSlugs?.includes(where.slug) ? { id: 'taken' } : null,
      ),
    ),
    find: jest.fn().mockResolvedValue(options.stored ?? []),
    findById: jest.fn(),
    create: jest.fn((value: Partial<JobPosting>) => value),
    save: jest.fn((value: Partial<JobPosting>) => {
      saved.push(value);
      return Promise.resolve({ id: 'posting-1', ...value });
    }),
  } as unknown as TenantScopedRepository<JobPosting>;
  const tenantContext = {
    getOrganizationId: jest.fn().mockReturnValue(TETHR),
    getUserId: jest.fn().mockReturnValue(null),
    run: jest.fn((_context: unknown, work: () => unknown) => work()),
  } as unknown as TenantContextService;
  const platformScope = {
    assertOperator: options.operatorError
      ? jest.fn().mockRejectedValue(options.operatorError)
      : jest.fn().mockResolvedValue({ userId: 'user-1', organizationId: TETHR, access: {} }),
    listClientOrganizationIds: jest.fn().mockResolvedValue([CLIENT]),
    resolveTethrOrganizationId: jest.fn().mockResolvedValue(TETHR),
  } as unknown as PlatformScopeService;
  const forms = {
    ensureApplicationForm: jest.fn().mockResolvedValue({ form: { id: 'form-1' } }),
  } as unknown as FormsService;
  const audit = { record: jest.fn().mockResolvedValue(undefined) } as unknown as AuditService;
  const unused = {} as never;
  const service = new AtsService(
    postings,
    unused,
    unused,
    unused,
    unused,
    unused,
    forms,
    {} as MessageQueueService,
    {} as DataSource,
    tenantContext,
    platformScope,
    audit,
  );
  return { service, saved, postings, tenantContext, platformScope };
};

describe('AtsService direct postings', () => {
  it('stores a custom apply link, reading a bare address as https', async () => {
    const { service, saved } = buildService();
    await service.createDirectPosting({ ...content, applyUrl: ' forms.gle/abc123 ', publish: true });
    expect(saved[0]).toMatchObject({ applyUrl: 'https://forms.gle/abc123' });
  });

  it.each(['javascript:alert(1)', 'mailto:jobs@example.com', 'not a link', 'apply'])(
    'refuses %s as an apply link',
    async (applyUrl) => {
      const { service } = buildService();
      await expect(
        service.createDirectPosting({ ...content, applyUrl, publish: true }),
      ).rejects.toThrow('web address');
    },
  );

  it('creates a live posting in the Tethr workspace with cleaned content', async () => {
    const { service, saved } = buildService();
    await service.createDirectPosting({ ...content, publish: true });

    const [posting] = saved;
    expect(posting).toMatchObject({
      organizationId: TETHR,
      sourceHiringRequestId: null,
      sourceOrganizationId: TETHR,
      title: 'Senior developer',
      slug: 'senior-developer',
      responsibilities: ['Ship features', 'Review code'],
      salaryMin: '1000.00',
      salaryCurrency: 'USD',
      isPublished: true,
      listedOnWebsite: true,
    });
    expect(posting.postedAt).toBeInstanceOf(Date);
  });

  it('saves a draft that is not live yet', async () => {
    const { service, saved } = buildService();
    await service.createDirectPosting({ ...content, publish: false });
    expect(saved[0]).toMatchObject({ isPublished: false, postedAt: null });
  });

  it('gives a repeated title the next free slug', async () => {
    const { service, saved } = buildService({
      existingSlugs: ['senior-developer', 'senior-developer-2'],
    });
    await service.createDirectPosting({ ...content, publish: true });
    expect(saved[0].slug).toBe('senior-developer-3');
  });

  it('can hire into a client workspace, and only a real one', async () => {
    const { service, saved } = buildService();
    await service.createDirectPosting({ ...content, hireIntoOrganizationId: CLIENT, publish: true });
    expect(saved[0].sourceOrganizationId).toBe(CLIENT);

    await expect(
      service.createDirectPosting({
        ...content,
        hireIntoOrganizationId: toId<OrganizationId>('someone-else'),
        publish: true,
      }),
    ).rejects.toThrow('Choose Tethr or one of its client workspaces');
  });

  it('refuses callers outside the Tethr workspace', async () => {
    const { service, saved } = buildService({
      operatorError: new ForbiddenError('Platform scope is restricted to the Tethr workspace'),
    });
    await expect(service.createDirectPosting({ ...content, publish: true })).rejects.toThrow(
      ForbiddenError,
    );
    expect(saved).toHaveLength(0);
  });

  it('rejects a minimum above the maximum', async () => {
    const { service } = buildService();
    await expect(
      service.createDirectPosting({ ...content, salaryMin: 2000, salaryMax: 1000, publish: true }),
    ).rejects.toThrow('The minimum salary is above the maximum');
  });

  it('lists only postings that have not closed, inside the Tethr workspace', async () => {
    const { service, tenantContext } = buildService({
      stored: [
        { id: 'open', closesOn: null },
        { id: 'future', closesOn: '2999-01-01' },
        { id: 'past', closesOn: '2000-01-01' },
      ],
    });
    const feed = await service.listWebsitePostings();

    expect(feed.postings.map((posting) => posting.id)).toEqual(['open', 'future']);
    expect(feed.formId).toBe('form-1');
    expect(feed.organizationId).toBe(TETHR);
    expect(tenantContext.run).toHaveBeenCalledWith(
      { organizationId: TETHR, userId: null },
      expect.any(Function),
    );
  });
});
