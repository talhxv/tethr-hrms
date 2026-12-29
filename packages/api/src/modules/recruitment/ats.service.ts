import {
  APPLICATION_OUTCOMES,
  APPLICATION_STAGES,
  JOBS,
  QUEUES,
  toId,
  type ApplicationOutcome,
  type ApplicationStage,
  type CandidateId,
  type CandidateDocumentId,
  type FormId,
  type FormSubmissionId,
  type HiringRequestId,
  type JobEmploymentType,
  type JobPostingId,
  type JobSalaryPeriod,
  type OrganizationId,
} from '@hrms/shared';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, type EntityManager, type FindOptionsWhere, In } from 'typeorm';

import { ConflictError, NotFoundError, ValidationFailedError } from '../../common/errors';
import { AuditService } from '../../core/audit/audit.service';
import { PERMISSIONS } from '../../core/authz/permissions';
import { MessageQueueService } from '../../core/queue/message-queue.service';
import { PlatformScopeService } from '../../core/tenancy/platform-scope.service';
import { TenantContextService } from '../../core/tenancy/tenant-context.service';
import { TenantScopedRepository } from '../../core/tenancy/tenant-scoped.repository';
import type { FormSubmission } from '../forms/entities/form-submission.entity';
import { FormsService } from '../forms/forms.service';

import {
  APPLICATION_REPOSITORY,
  CANDIDATE_DOCUMENT_REPOSITORY,
  CANDIDATE_REPOSITORY,
  CV_PARSE_REPOSITORY,
  JOB_POSTING_REPOSITORY,
} from './ats.tokens';
import {
  Application,
} from './entities/application.entity';
import { CandidateDocument } from './entities/candidate-document.entity';
import { Candidate } from './entities/candidate.entity';
import { CvParse } from './entities/cv-parse.entity';
import { HiringRequest } from './entities/hiring-request.entity';
import { JobPosting } from './entities/job-posting.entity';
import { HIRING_REQUEST_REPOSITORY } from './recruitment.tokens';

export type CreateCandidateData = {
  readonly fullName: string;
  readonly email: string;
  readonly phone?: string | null;
  readonly linkedin?: string | null;
  readonly portfolio?: string | null;
  readonly source?: string;
};

export type UpdateApplicationData = {
  readonly applicationId: string;
  readonly stage?: ApplicationStage;
  readonly outcome?: ApplicationOutcome;
  readonly onHold?: boolean;
  readonly holdReason?: string | null;
  readonly manualRating?: number | null;
  readonly notes?: string | null;
};

const slugify = (value: string): string =>
  value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 180) || 'role';

const numeric = (value: string | undefined): string | null => {
  if (value === undefined || value.trim() === '') return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed.toFixed(2) : null;
};

// Public submissions are untrusted: values are trimmed and clipped to the
// destination column width so a malformed answer cannot fail the projection
// after the outbox has already retried it.
const bounded = (value: string | undefined, maxLength: number): string | null => {
  const trimmed = value?.trim();
  return trimmed ? trimmed.slice(0, maxLength) : null;
};

const integer = (value: string | undefined): number | null => {
  if (value === undefined || value.trim() === '') return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? Math.trunc(parsed) : null;
};

const currencyCode = (value: string | undefined): string | null => {
  const code = value?.trim().toUpperCase() ?? '';
  return /^[A-Z]{3}$/.test(code) ? code : null;
};

// The advertised content of a posting: everything the careers page renders.
export type JobPostingContent = {
  readonly title: string;
  readonly description: string | null;
  readonly tagline: string | null;
  readonly responsibilities: readonly string[];
  readonly requirements: readonly string[];
  readonly note: string | null;
  readonly employmentType: JobEmploymentType | null;
  readonly location: string | null;
  readonly department: string | null;
  readonly salaryMin: number | null;
  readonly salaryMax: number | null;
  readonly salaryCurrency: string | null;
  readonly salaryPeriod: JobSalaryPeriod | null;
  readonly publishSalaryRange: boolean;
  readonly listedOnWebsite: boolean;
  readonly closesOn: string | null;
  readonly applyUrl: string | null;
};

const MAX_LIST_ITEMS = 20;

const cleanList = (items: readonly string[], label: string): string[] => {
  const cleaned = items.map((item) => item.trim()).filter((item) => item !== '');
  if (cleaned.length > MAX_LIST_ITEMS) {
    throw new ValidationFailedError(`Keep ${label} to ${MAX_LIST_ITEMS} points or fewer`);
  }
  return cleaned.map((item) => item.slice(0, 300));
};

const optionalText = (value: string | null | undefined, maxLength: number): string | null => {
  const trimmed = value?.trim();
  return trimmed ? trimmed.slice(0, maxLength) : null;
};

const MAX_APPLY_URL_LENGTH = 1000;

// The careers page renders this as a link, so only web addresses are allowed.
// A pasted address without a scheme ("forms.gle/abc") is read as https.
const normalizeApplyUrl = (value: string | null): string | null => {
  const trimmed = value?.trim() ?? '';
  if (trimmed === '') return null;
  const withScheme = /^[a-z][a-z0-9+.-]*:/i.test(trimmed) ? trimmed : `https://${trimmed}`;
  let url: URL | null = null;
  try {
    url = new URL(withScheme);
  } catch {
    url = null;
  }
  const isWebAddress =
    url !== null &&
    (url.protocol === 'https:' || url.protocol === 'http:') &&
    url.hostname.includes('.') &&
    !/\s/.test(trimmed);
  if (!url || !isWebAddress) {
    throw new ValidationFailedError(
      'Enter the apply link as a web address, such as https://forms.gle/abc123',
    );
  }
  // Rejected rather than clipped: a shortened link would point somewhere else.
  if (url.href.length > MAX_APPLY_URL_LENGTH) {
    throw new ValidationFailedError('The apply link is too long. Use the form’s short link');
  }
  return url.href;
};

const normalizePostingContent = (
  input: JobPostingContent,
): Omit<JobPostingContent, 'salaryMin' | 'salaryMax'> & {
  readonly salaryMin: string | null;
  readonly salaryMax: string | null;
  readonly responsibilities: string[];
  readonly requirements: string[];
} => {
  const title = input.title.trim();
  if (title === '') {
    throw new ValidationFailedError('A job posting needs a title');
  }
  const { salaryMin, salaryMax } = input;
  if (salaryMin !== null && salaryMax !== null && salaryMin > salaryMax) {
    throw new ValidationFailedError('The minimum salary is above the maximum');
  }
  const currency = input.salaryCurrency?.trim().toUpperCase() ?? '';
  if (currency !== '' && !/^[A-Z]{3}$/.test(currency)) {
    throw new ValidationFailedError('Use a three-letter currency code, such as USD or PKR');
  }
  return {
    title: title.slice(0, 200),
    description: optionalText(input.description, 10000),
    tagline: optionalText(input.tagline, 160),
    responsibilities: cleanList(input.responsibilities, 'responsibilities'),
    requirements: cleanList(input.requirements, 'requirements'),
    note: optionalText(input.note, 500),
    employmentType: input.employmentType,
    location: optionalText(input.location, 120),
    department: optionalText(input.department, 120),
    salaryMin: salaryMin === null ? null : salaryMin.toFixed(2),
    salaryMax: salaryMax === null ? null : salaryMax.toFixed(2),
    salaryCurrency: currency === '' ? null : currency,
    salaryPeriod: input.salaryPeriod,
    publishSalaryRange: input.publishSalaryRange,
    listedOnWebsite: input.listedOnWebsite,
    closesOn: input.closesOn,
    applyUrl: normalizeApplyUrl(input.applyUrl),
  };
};

const contentOf = (posting: JobPosting): JobPostingContent => ({
  title: posting.title,
  description: posting.description,
  tagline: posting.tagline,
  responsibilities: posting.responsibilities,
  requirements: posting.requirements,
  note: posting.note,
  employmentType: posting.employmentType,
  location: posting.location,
  department: posting.department,
  salaryMin: posting.salaryMin === null ? null : Number(posting.salaryMin),
  salaryMax: posting.salaryMax === null ? null : Number(posting.salaryMax),
  salaryCurrency: posting.salaryCurrency,
  salaryPeriod: posting.salaryPeriod,
  publishSalaryRange: posting.publishSalaryRange,
  listedOnWebsite: posting.listedOnWebsite,
  closesOn: posting.closesOn,
  applyUrl: posting.applyUrl,
});

const EMAIL_PATTERN =/^[^\s@]+@(?=[^\s@][^\s@]*\.[^\s@])[^\s@]+$/;

// Postgres unique-violation, as surfaced by the pg driver (same check the
// finance services use).
const isUniqueViolation = (cause: unknown): boolean => {
  const driverError = (cause as { readonly driverError?: { readonly code?: string } }).driverError;
  return driverError?.code === '23505';
};

// The partial index behind one-open-application-per-role. Matching the
// constraint name keeps unrelated 23505s (e.g. the primary key) from being
// mislabelled as a domain conflict.
const isActiveApplicationViolation = (cause: unknown): boolean => {
  const driverError = (
    cause as {
      readonly driverError?: { readonly code?: string; readonly constraint?: string };
    }
  ).driverError;
  return (
    driverError?.code === '23505' &&
    (driverError.constraint === undefined ||
      driverError.constraint === 'applications_org_candidate_posting_active_unique')
  );
};

// The ATS core: postings, the candidate pool, applications and CV documents.
// Everything lives in the operator's (Tethr's) workspace; client visibility is
// a narrow projection added with shortlists.
@Injectable()
export class AtsService {
  private readonly logger = new Logger(AtsService.name);

  constructor(
    @Inject(JOB_POSTING_REPOSITORY) private readonly postings: TenantScopedRepository<JobPosting>,
    @Inject(CANDIDATE_REPOSITORY) private readonly candidates: TenantScopedRepository<Candidate>,
    @Inject(APPLICATION_REPOSITORY) private readonly applications: TenantScopedRepository<Application>,
    @Inject(CANDIDATE_DOCUMENT_REPOSITORY)
    private readonly candidateDocuments: TenantScopedRepository<CandidateDocument>,
    @Inject(CV_PARSE_REPOSITORY) private readonly cvParses: TenantScopedRepository<CvParse>,
    @Inject(HIRING_REQUEST_REPOSITORY)
    private readonly hiringRequests: TenantScopedRepository<HiringRequest>,
    private readonly forms: FormsService,
    private readonly queue: MessageQueueService,
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly tenantContext: TenantContextService,
    private readonly platformScope: PlatformScopeService,
    private readonly audit: AuditService,
  ) {}

  // --- Postings -----------------------------------------------------------------

  // One posting per hiring request (re-running returns the existing one). The
  // posting snapshots the request's briefing facts in Tethr's workspace and
  // keeps the client's org id for the projection back-edge. The board publishes
  // client requests by passing their workspace: the request is read there under
  // platform scope, while the posting is still created in the caller's
  // (Tethr's) workspace.
  async publishPostingFromRequest(
    hiringRequestId: HiringRequestId,
    sourceOrganizationId?: OrganizationId | null,
  ): Promise<JobPosting> {
    const organizationId = this.tenantContext.getOrganizationId();
    if (sourceOrganizationId && sourceOrganizationId !== organizationId) {
      await this.platformScope.assertOperator(PERMISSIONS.hiringRequestManage);
      const request = await this.platformScope.switchTo(
        {
          organizationId: sourceOrganizationId,
          purpose: 'hiring request publish',
          resourceType: 'hiring_request',
          resourceId: hiringRequestId,
        },
        () => this.loadRequestForPublish(hiringRequestId),
      );
      return this.createOrReopenPosting(request);
    }
    return this.createOrReopenPosting(await this.loadRequestForPublish(hiringRequestId));
  }

  private async loadRequestForPublish(hiringRequestId: HiringRequestId): Promise<HiringRequest> {
    const request = await this.hiringRequests.findById(hiringRequestId);
    if (!request) {
      throw new NotFoundError('Hiring request not found', { id: hiringRequestId });
    }
    if (request.status === 'filled' || request.status === 'cancelled') {
      throw new ConflictError('A closed request cannot be published');
    }
    return request;
  }

  private async createOrReopenPosting(request: HiringRequest): Promise<JobPosting> {
    const organizationId = this.tenantContext.getOrganizationId();
    // One posting per request is the intent; if legacy duplicates exist, the
    // earliest is the canonical document and the rest are taken down so the
    // read path and this publish can never disagree about what is live.
    const existing = await this.postings.find({
      where: { sourceHiringRequestId: request.id } as FindOptionsWhere<JobPosting>,
      order: { createdAt: 'ASC' },
    });
    const [posting, ...duplicates] = existing;
    for (const duplicate of duplicates) {
      if (duplicate.isPublished) {
        duplicate.isPublished = false;
        await this.postings.save(duplicate);
      }
    }
    const saved = posting
      ? await (async () => {
          posting.isPublished = true;
          posting.postedAt = posting.postedAt ?? new Date();
          return this.postings.save(posting);
        })()
      : await this.postings.save(
          this.postings.create({
            organizationId,
            sourceHiringRequestId: request.id,
            sourceOrganizationId: request.organizationId,
            title: request.positionTitle,
            slug: `${slugify(request.positionTitle)}-${request.id.slice(0, 8)}`,
            description: request.jobDescription,
            salaryMin: request.salaryMin,
            salaryMax: request.salaryMax,
            salaryCurrency: request.salaryCurrency,
            isPublished: true,
            publishSalaryRange: true,
            postedAt: new Date(),
            closesOn: request.targetFillDate,
          }),
        );
    return saved;
  }

  listPostings(): Promise<JobPosting[]> {
    return this.postings.find({ order: { postedAt: 'DESC' } });
  }

  async getPosting(id: JobPostingId): Promise<JobPosting> {
    const posting = await this.postings.findById(id);
    if (!posting) {
      throw new NotFoundError('Job posting not found', { id });
    }
    return posting;
  }

  // The posting born from a request, so the operator panel can show live state
  // after a reload (the publish response carries the id only in-session). The
  // oldest row is canonical if legacy duplicates exist.
  getPostingForRequest(hiringRequestId: HiringRequestId): Promise<JobPosting | null> {
    return this.postings.findOne({
      where: { sourceHiringRequestId: hiringRequestId } as FindOptionsWhere<JobPosting>,
      order: { createdAt: 'ASC' },
    });
  }

  // Pulls a posting off the air without touching its request. Closing the
  // request also does this automatically (RecruitmentService); this is the
  // operator lever for a live posting whose request stands.
  async unpublishPosting(postingId: JobPostingId): Promise<JobPosting> {
    const posting = await this.postings.findById(postingId);
    if (!posting) {
      throw new NotFoundError('Job posting not found', { id: postingId });
    }
    if (!posting.isPublished) {
      return posting;
    }
    posting.isPublished = false;
    const saved = await this.postings.save(posting);
    await this.audit.record({
      action: 'unpublish',
      resourceType: 'job_posting',
      resourceId: saved.id,
      after: { sourceHiringRequestId: saved.sourceHiringRequestId },
    });
    return saved;
  }

  // --- Direct postings (Tethr HR posts a role without a hiring request) ---------

  // Restricted to the Tethr workspace: the careers page lists Tethr's postings
  // only. `hireIntoOrganizationId` is where an accepted offer lands the hire —
  // Tethr itself (the default) or one of its client workspaces.
  async createDirectPosting(input: JobPostingContent & {
    readonly hireIntoOrganizationId?: OrganizationId | null;
    readonly publish: boolean;
  }): Promise<JobPosting> {
    const operator = await this.platformScope.assertOperator(PERMISSIONS.hiringRequestManage);
    const hireInto = input.hireIntoOrganizationId ?? operator.organizationId;
    if (hireInto !== operator.organizationId) {
      const clients = await this.platformScope.listClientOrganizationIds();
      if (!clients.includes(hireInto)) {
        throw new ValidationFailedError('Choose Tethr or one of its client workspaces');
      }
    }
    const content = normalizePostingContent(input);
    const posting = await this.postings.save(
      this.postings.create({
        organizationId: operator.organizationId,
        sourceHiringRequestId: null,
        sourceOrganizationId: hireInto,
        slug: await this.uniqueSlug(content.title),
        ...content,
        isPublished: input.publish,
        postedAt: input.publish ? new Date() : null,
      }),
    );
    await this.audit.record({
      action: 'create',
      resourceType: 'job_posting',
      resourceId: posting.id,
      after: { title: posting.title, isPublished: posting.isPublished },
    });
    return posting;
  }

  // Edits the advertised content of any posting, request-born or direct. The
  // slug stays put so links already shared keep working.
  async updatePostingContent(
    postingId: JobPostingId,
    input: Partial<JobPostingContent>,
  ): Promise<JobPosting> {
    await this.platformScope.assertOperator(PERMISSIONS.hiringRequestManage);
    const posting = await this.getPosting(postingId);
    const merged = normalizePostingContent({ ...contentOf(posting), ...input });
    Object.assign(posting, merged);
    const saved = await this.postings.save(posting);
    await this.audit.record({
      action: 'update',
      resourceType: 'job_posting',
      resourceId: saved.id,
      after: {
        title: saved.title,
        listedOnWebsite: saved.listedOnWebsite,
        applyUrl: saved.applyUrl,
      },
    });
    return saved;
  }

  // Puts a direct posting back on the air. A request-born posting is
  // re-published from its request, which re-checks that the request is open.
  async publishDirectPosting(postingId: JobPostingId): Promise<JobPosting> {
    await this.platformScope.assertOperator(PERMISSIONS.hiringRequestManage);
    const posting = await this.getPosting(postingId);
    if (posting.sourceHiringRequestId !== null) {
      throw new ConflictError('Publish this posting from its hiring request');
    }
    if (posting.isPublished) {
      return posting;
    }
    posting.isPublished = true;
    posting.postedAt = posting.postedAt ?? new Date();
    const saved = await this.postings.save(posting);
    await this.audit.record({
      action: 'publish',
      resourceType: 'job_posting',
      resourceId: saved.id,
    });
    return saved;
  }

  // What the tethrhq.com careers page shows: live postings in Tethr's
  // workspace that are switched on for the website. Called without a login,
  // so it establishes Tethr's tenant itself and reads nothing else.
  // Returns the application form and workspace too, so the caller can mint each
  // posting's signed apply link.
  async listWebsitePostings(): Promise<{
    readonly postings: readonly JobPosting[];
    readonly formId: FormId | null;
    readonly organizationId: OrganizationId;
  }> {
    const organizationId = await this.platformScope.resolveTethrOrganizationId();
    const today = new Date().toISOString().slice(0, 10);
    return this.tenantContext.run({ organizationId, userId: null }, async () => {
      const live = (
        await this.postings.find({
          where: { isPublished: true, listedOnWebsite: true } as FindOptionsWhere<JobPosting>,
          order: { postedAt: 'DESC' },
        })
      ).filter((posting) => posting.closesOn === null || posting.closesOn >= today);
      if (live.length === 0) {
        return { postings: live, formId: null, organizationId };
      }
      const form = await this.forms.ensureApplicationForm();
      return { postings: live, formId: toId<FormId>(form.form.id), organizationId };
    });
  }

  private async uniqueSlug(title: string): Promise<string> {
    const base = slugify(title);
    for (let suffix = 1; suffix < 50; suffix += 1) {
      const candidate = suffix === 1 ? base : `${base}-${suffix}`;
      const taken = await this.postings.findOne({
        where: { slug: candidate } as FindOptionsWhere<JobPosting>,
      });
      if (!taken) {
        return candidate;
      }
    }
    return `${base}-${Date.now().toString(36)}`;
  }

  // The workspace's standard application form, shared by every posting.
  async applicationFormId(): Promise<FormId> {
    const form = await this.forms.ensureApplicationForm();
    return toId<FormId>(form.form.id);
  }

  // The first consumer of the form builder: the standard application form is the
  // posting's form, and the link carries the posting id as its context.
  async applicationFormForPosting(postingId: JobPostingId): Promise<{ formId: FormId; posting: JobPosting }> {
    const posting = await this.getPosting(postingId);
    const form = await this.forms.ensureApplicationForm();
    return { formId: toId<FormId>(form.form.id), posting };
  }

  // --- Candidates ---------------------------------------------------------------

  listCandidates(): Promise<Candidate[]> {
    return this.candidates.find({ order: { createdAt: 'DESC' } });
  }

  async getCandidate(id: CandidateId, manager?: EntityManager): Promise<Candidate> {
    // Callers inside a unit of work pass their manager so a candidate created
    // earlier in that same transaction is visible (application intake).
    const candidate = manager
      ? await manager.getRepository(Candidate).findOne({
          where: {
            id,
            organizationId: this.tenantContext.getOrganizationId(),
          } as FindOptionsWhere<Candidate>,
        })
      : await this.candidates.findById(id);
    if (!candidate) {
      throw new NotFoundError('Candidate not found', { id });
    }
    return candidate;
  }

  async createCandidate(input: CreateCandidateData, manager?: EntityManager): Promise<Candidate> {
    const email = input.email.trim().toLowerCase();
    const organizationId = this.tenantContext.getOrganizationId();
    const payload = {
      organizationId,
      fullName: input.fullName.trim(),
      email,
      phone: input.phone ?? null,
      linkedin: input.linkedin ?? null,
      portfolio: input.portfolio ?? null,
      source: input.source ?? 'manual',
      consentGivenAt: null,
    };
    try {
      if (manager) {
        // Savepoint: a lost unique-race must not poison a shared transaction.
        return await manager.transaction((inner) =>
          inner.save(inner.create(Candidate, payload)),
        );
      }
      return await this.candidates.save(this.candidates.create(payload));
    } catch (error) {
      if ((error as { code?: string }).code === '23505') {
        throw new ConflictError('A candidate with that email already exists', { email });
      }
      throw error;
    }
  }

  // --- Applications -------------------------------------------------------------

  listApplications(): Promise<Application[]> {
    return this.applications.find({ order: { createdAt: 'DESC' } });
  }

  applicationsForCandidate(candidateId: CandidateId): Promise<Application[]> {
    return this.applications.find({ where: { candidateId }, order: { createdAt: 'DESC' } });
  }

  applicationsForPosting(jobPostingId: JobPostingId): Promise<Application[]> {
    return this.applications.find({ where: { jobPostingId }, order: { createdAt: 'DESC' } });
  }

  // How many applications each posting has, in one query for a whole list. A
  // posting with none is left out of the map.
  async applicationCountsByPosting(
    postingIds: readonly string[],
  ): Promise<ReadonlyMap<string, number>> {
    const counts = new Map<string, number>();
    if (postingIds.length === 0) return counts;
    const rows = await this.applications.find({
      where: { jobPostingId: In([...postingIds]) },
      select: { id: true, jobPostingId: true },
    });
    for (const row of rows) {
      counts.set(row.jobPostingId, (counts.get(row.jobPostingId) ?? 0) + 1);
    }
    return counts;
  }

  // Applications ready for an interview (shortlisted or already interviewing);
  // the schedule picker ranks by the human rating first.
  shortlistReadyApplications(): Promise<Application[]> {
    return this.applications.find({
      where: { stage: In(['shortlisted', 'interviewing']) },
      order: { createdAt: 'DESC' },
    });
  }

  async updateApplication(input: UpdateApplicationData): Promise<Application> {
    const application = await this.applications.findById(input.applicationId);
    if (!application) {
      throw new NotFoundError('Application not found', { id: input.applicationId });
    }
    if (input.stage !== undefined) {
      if (!APPLICATION_STAGES.includes(input.stage)) {
        throw new ValidationFailedError('Unknown application stage', { stage: input.stage });
      }
      application.stage = input.stage;
    }
    if (input.outcome !== undefined) {
      if (!APPLICATION_OUTCOMES.includes(input.outcome)) {
        throw new ValidationFailedError('Unknown application outcome', { outcome: input.outcome });
      }
      // Reactivating one application while another is open for the same person
      // and role would violate the active-application guarantee (and the index
      // behind it); refuse it with a message instead of a constraint error.
      if (input.outcome === 'active' && application.outcome !== 'active') {
        const other = await this.applications.findOne({
          where: {
            candidateId: application.candidateId,
            jobPostingId: application.jobPostingId,
            outcome: 'active',
          } as FindOptionsWhere<Application>,
        });
        if (other && other.id !== application.id) {
          throw new ConflictError(
            'Another active application already exists for this candidate and role',
            { applicationId: other.id },
          );
        }
      }
      application.outcome = input.outcome;
    }
    if (input.onHold !== undefined) {
      application.onHold = input.onHold;
      if (!input.onHold) application.holdReason = null;
    }
    if (input.holdReason !== undefined && application.onHold) {
      application.holdReason = input.holdReason;
    }
    if (input.manualRating !== undefined) {
      if (input.manualRating !== null && (input.manualRating < 1 || input.manualRating > 5)) {
        throw new ValidationFailedError('Rating must be between 1 and 5');
      }
      application.manualRating = input.manualRating;
    }
    if (input.notes !== undefined) {
      application.notes = input.notes;
    }
    try {
      return await this.applications.save(application);
    } catch (cause) {
      // Two reactivations can pass the pre-check concurrently; translate the
      // index violation into the same domain conflict the pre-check raises.
      if (isActiveApplicationViolation(cause)) {
        throw new ConflictError(
          'Another active application already exists for this candidate and role',
          { applicationId: application.id },
        );
      }
      throw cause;
    }
  }

  // --- Projection: a form submission becomes a candidate + application --------

  // Consumes `form.submitted` (target 'application'). The submission's `mapsTo`
  // fields are projected onto the candidate (the person, latest known) and the
  // application (what was said at submission time), a CandidateDocument records
  // the CV, and a parse job is enqueued for the AI seam. The consumer passes its
  // transaction manager so every projection write shares the idempotency ledger
  // transaction.
  async applyFormSubmission(
    submissionId: FormSubmissionId,
    manager?: EntityManager,
  ): Promise<Application | null> {
    const run = async (target: EntityManager): Promise<Application | null> => {
      const organizationId = this.tenantContext.getOrganizationId();
      const { submission, fields } = await this.forms.getSubmissionForProjection(submissionId);
      const postingRef =
        typeof submission.metadata.refId === 'string' ? submission.metadata.refId : null;
      if (!postingRef) {
        // No dead ends: an unprojectable submission is recorded as rejected with
        // a reason instead of sitting pending forever.
        await this.forms.markSubmissionRejected(
          submissionId,
          'The submission is missing its posting context',
          target,
        );
        return null;
      }
      const posting = await this.postings.findById(postingRef);
      if (!posting) {
        await this.forms.markSubmissionRejected(
          submissionId,
          'The posting is no longer available',
          target,
        );
        return null;
      }
      // A link can outlive the posting it was minted for (form links live for
      // weeks). Record the late application with a reason instead of dropping it
      // silently, and never create a live screening application for a closed role.
      const today = new Date().toISOString().slice(0, 10);
      if (!posting.isPublished) {
        await this.forms.markSubmissionRejected(
          submissionId,
          'The posting is no longer accepting applications',
          target,
        );
        return null;
      }
      if (posting.closesOn !== null && posting.closesOn < today) {
        await this.forms.markSubmissionRejected(
          submissionId,
          `The posting closed on ${posting.closesOn}`,
          target,
        );
        return null;
      }

      const byMap = new Map<string, string>();
      for (const field of fields) {
        if (!field.mapsTo) continue;
        const answer = submission.answers[field.fieldKey];
        if (answer !== undefined && answer.trim() !== '') {
          byMap.set(field.mapsTo, answer.trim());
        }
      }
      const email = bounded(byMap.get('candidate.email')?.toLowerCase(), 320);
      if (!email || !EMAIL_PATTERN.test(email)) {
        await this.forms.markSubmissionRejected(
          submissionId,
          'A valid candidate email is required',
          target,
        );
        return null;
      }

      // The relay retries a projection that failed part-way; a submission that
      // already produced an application must not produce a second one.
      const alreadyProjected = await target.findOne(Application, {
        where: { organizationId, formSubmissionId: submission.id } as FindOptionsWhere<Application>,
      });
      if (alreadyProjected) {
        await this.ensureResumeRecorded(alreadyProjected.candidateId, submission, target);
        return alreadyProjected;
      }

      const candidate = await this.findOrCreateCandidate(
        {
          fullName: bounded(byMap.get('candidate.fullName'), 200) ?? email,
          email,
          phone: bounded(byMap.get('candidate.phone'), 64),
          linkedin: bounded(byMap.get('candidate.linkedin'), 320),
          portfolio: bounded(byMap.get('candidate.portfolio'), 320),
          // This path only ever runs for a public application submission, so the
          // person arrived through the form. Without it createCandidate falls
          // back to 'manual' and the Candidates page says "Added by hand".
          source: 'form',
        },
        target,
      );

      // One open application per person and posting: a second submission while an
      // earlier one is still active is refused with a reason (a rejected or
      // withdrawn candidate may re-apply later as a new row). The partial unique
      // index is the backstop under a concurrent duplicate.
      const activeApplication = await target.findOne(Application, {
        where: {
          organizationId,
          candidateId: candidate.id,
          jobPostingId: posting.id,
          outcome: 'active',
        } as FindOptionsWhere<Application>,
      });
      if (activeApplication) {
        await this.ensureResumeRecorded(candidate.id, submission, target);
        await this.forms.markSubmissionRejected(
          submissionId,
          'You already have an active application for this role',
          target,
        );
        return null;
      }

      let application: Application;
      try {
        // Savepoint: a lost race with the partial unique index must not poison
        // the surrounding ledger transaction — we still record the CV and reject.
        application = await target.transaction((inner) =>
          inner.save(
            inner.create(Application, {
              organizationId,
              candidateId: candidate.id,
              jobPostingId: posting.id,
              formSubmissionId: submission.id,
              stage: 'screening',
              outcome: 'active',
              onHold: false,
              holdReason: null,
              expectedSalary: numeric(byMap.get('application.expectedSalary')),
              salaryCurrency: currencyCode(byMap.get('application.salaryCurrency')),
              currentSalary: numeric(byMap.get('application.currentSalary')),
              currentTitle: bounded(byMap.get('application.currentTitle'), 200),
              yearsExperience: integer(byMap.get('application.yearsExperience')),
              location: bounded(byMap.get('application.location'), 200),
              skills: bounded(byMap.get('application.skills'), 20000),
              coverNote: bounded(byMap.get('application.coverNote'), 20000),
              manualRating: null,
              notes: null,
            }),
          ),
        );
      } catch (cause) {
        if (!isUniqueViolation(cause)) {
          throw cause;
        }
        // The pre-check lost a race with another submission: still record the CV
        // (the person applied, and the document is theirs), then reject.
        await this.ensureResumeRecorded(candidate.id, submission, target);
        await this.forms.markSubmissionRejected(
          submissionId,
          'You already have an active application for this role',
          target,
        );
        return null;
      }

      await this.ensureResumeRecorded(candidate.id, submission, target);
      await this.forms.markSubmissionProjected(submissionId, 'application', application.id, target);
      return application;
    };
    return manager ? run(manager) : this.dataSource.transaction(run);
  }

  private async ensureResumeRecorded(
    candidateId: string,
    submission: FormSubmission,
    manager?: EntityManager,
  ): Promise<void> {
    const resume = submission.files.find((file) => file.fieldKey === 'resume');
    if (resume) {
      await this.recordCandidateDocument(candidateId, resume, manager);
    }
  }

  private async findOrCreateCandidate(
    input: CreateCandidateData,
    manager?: EntityManager,
  ): Promise<Candidate> {
    const organizationId = this.tenantContext.getOrganizationId();
    const existing = manager
      ? await manager.findOne(Candidate, {
          where: { organizationId, email: input.email } as FindOptionsWhere<Candidate>,
        })
      : await this.candidates.findOne({ where: { email: input.email } });
    if (!existing) {
      return this.createCandidate(input, manager);
    }
    // Latest known wins for the person's present-tense facts; application
    // history stays on the application rows.
    existing.fullName = input.fullName || existing.fullName;
    existing.phone = input.phone ?? existing.phone;
    existing.linkedin = input.linkedin ?? existing.linkedin;
    existing.portfolio = input.portfolio ?? existing.portfolio;
    return manager ? manager.save(existing) : this.candidates.save(existing);
  }

  private async recordCandidateDocument(
    candidateId: string,
    resume: { storageKey: string; fileName: string; contentType: string; sizeBytes: number },
    manager?: EntityManager,
  ): Promise<void> {
    const organizationId = this.tenantContext.getOrganizationId();
    // Retried projections must not version the same submission's CV twice.
    const alreadyStored = manager
      ? await manager.findOne(CandidateDocument, {
          where: {
            organizationId,
            candidateId: toId<CandidateId>(candidateId),
            storageKey: resume.storageKey,
          } as FindOptionsWhere<CandidateDocument>,
        })
      : await this.candidateDocuments.findOne({
          where: { candidateId: toId<CandidateId>(candidateId), storageKey: resume.storageKey },
        });
    if (alreadyStored) {
      await this.ensureCvParse(alreadyStored.id, manager);
      return;
    }
    const versions = manager
      ? await manager.find(CandidateDocument, {
          where: {
            organizationId,
            candidateId: toId<CandidateId>(candidateId),
            label: 'resume',
          } as FindOptionsWhere<CandidateDocument>,
        })
      : await this.candidateDocuments.find({
          where: { candidateId: toId<CandidateId>(candidateId), label: 'resume' },
        });
    const nextVersion = versions.reduce((max, doc) => Math.max(max, doc.versionNumber), 0) + 1;
    const payload = {
      organizationId,
      candidateId: toId<CandidateId>(candidateId),
      label: 'resume',
      versionNumber: nextVersion,
      storageKey: resume.storageKey,
      fileName: resume.fileName,
      contentType: resume.contentType,
      sizeBytes: String(resume.sizeBytes),
    };
    const document = manager
      ? await manager.save(manager.create(CandidateDocument, payload))
      : await this.candidateDocuments.save(this.candidateDocuments.create(payload));
    await this.ensureCvParse(document.id, manager);
  }

  // The parse record and the job that fills it are created together and only
  // once per document, so a retried projection cannot queue a duplicate parse.
  private async ensureCvParse(
    candidateDocumentId: string,
    manager?: EntityManager,
  ): Promise<void> {
    const organizationId = this.tenantContext.getOrganizationId();
    const existing = manager
      ? await manager.findOne(CvParse, {
          where: {
            organizationId,
            candidateDocumentId,
          } as FindOptionsWhere<CvParse>,
        })
      : await this.cvParses.findOne({ where: { candidateDocumentId } });
    if (existing) return;
    const payload = {
      organizationId,
      candidateDocumentId,
      status: 'pending' as const,
      extractedText: null,
      structured: {},
      score: null,
      provider: null,
      parsedAt: null,
    };
    if (manager) {
      // Inside a caller transaction: create the row only. The Redis enqueue is
      // an external side effect and must not run before commit (a rollback would
      // leave the job pointing at a missing document), so the consumer enqueues
      // after its ledger transaction commits; the reconcile script covers
      // failures.
      await manager.save(manager.create(CvParse, payload));
      return;
    }
    await this.cvParses.save(this.cvParses.create(payload));
    await this.enqueueCvParse(organizationId, candidateDocumentId);
  }

  // Re-enqueues every CvParse row still pending — an enqueue that failed when
  // the projection committed. Idempotent: the jobId dedupes against a job
  // already queued, and a successful parse flips the row out of `pending`.
  async reconcilePendingCvParses(): Promise<number> {
    const organizationId = this.tenantContext.getOrganizationId();
    const pending = await this.cvParses.find({
      where: { organizationId, status: 'pending' } as FindOptionsWhere<CvParse>,
    });
    let enqueued = 0;
    for (const parse of pending) {
      const sent = await this.enqueueCvParse(organizationId, parse.candidateDocumentId);
      if (sent) {
        enqueued += 1;
      }
    }
    return enqueued;
  }

  private async enqueueCvParse(
    organizationId: OrganizationId,
    candidateDocumentId: string,
  ): Promise<boolean> {
    try {
      await this.queue.add(
        QUEUES.default,
        JOBS.parseCv,
        {
          organizationId,
          candidateDocumentId: toId<CandidateDocumentId>(candidateDocumentId),
        },
        { jobId: `parse-cv:${candidateDocumentId}` },
      );
      return true;
    } catch (cause) {
      this.logger.warn(
        `Could not enqueue the CV parse for document ${candidateDocumentId}: ${
          cause instanceof Error ? cause.message : String(cause)
        }`,
      );
      return false;
    }
  }

  // Used by the resolver to label applications with their posting.
  async postingsByIds(ids: readonly string[]): Promise<Map<string, JobPosting>> {
    if (ids.length === 0) return new Map();
    const rows = await this.postings.find({ where: { id: In([...ids]) } });
    return new Map(rows.map((row) => [row.id, row]));
  }

  async candidatesByIds(ids: readonly string[]): Promise<Map<string, Candidate>> {
    if (ids.length === 0) return new Map();
    const rows = await this.candidates.find({ where: { id: In([...ids]) } });
    return new Map(rows.map((row) => [row.id, row]));
  }

  async applicationsByIds(ids: readonly string[]): Promise<Map<string, Application>> {
    if (ids.length === 0) return new Map();
    const rows = await this.applications.find({ where: { id: In([...ids]) } });
    return new Map(rows.map((row) => [row.id, row]));
  }

  // Which candidates have at least one CV on file — one query for a whole list.
  async resumePresenceByCandidateIds(ids: readonly string[]): Promise<ReadonlySet<string>> {
    if (ids.length === 0) return new Set();
    const rows = await this.candidateDocuments.find({
      where: { candidateId: In([...ids]), label: 'resume' },
    });
    return new Set(rows.map((row) => row.candidateId));
  }

  // The parse state of each candidate's latest resume, batched for the pool.
  // The provider call is a seam today, so a row reads `pending`; surfaces show
  // that instead of pretending the pipeline is doing something it is not.
  async cvParseByCandidateIds(ids: readonly string[]): Promise<ReadonlyMap<string, CvParse>> {
    if (ids.length === 0) return new Map();
    const documents = await this.candidateDocuments.find({
      where: { candidateId: In([...ids]), label: 'resume' },
      order: { versionNumber: 'ASC' },
    });
    const latest = new Map<string, CandidateDocument>();
    for (const document of documents) {
      // Ascending version: the last row for a candidate is the latest resume.
      latest.set(document.candidateId, document);
    }
    if (latest.size === 0) return new Map();
    const parses = await this.cvParses.find({
      where: { candidateDocumentId: In([...latest.values()].map((document) => document.id)) },
    });
    const byDocument = new Map(parses.map((parse) => [parse.candidateDocumentId, parse]));
    const result = new Map<string, CvParse>();
    for (const [candidateId, document] of latest) {
      const parse = byDocument.get(document.id);
      if (parse) result.set(candidateId, parse);
    }
    return result;
  }
}