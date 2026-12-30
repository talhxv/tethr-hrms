import {
  toId,
  type CandidateId,
  type HiringRequestId,
  type IsoDate,
  type JobEmploymentType,
  type JobPostingId,
  type JobSalaryPeriod,
  type OrganizationId,
  type SeparationType,
} from '@hrms/shared';
import { UseGuards } from '@nestjs/common';
import { Args, ID, Mutation, Query, Resolver } from '@nestjs/graphql';

import { FormTokenService } from '../../core/auth/form-token.service';
import { PERMISSIONS } from '../../core/authz/permissions';
import { PermissionsGuard } from '../../core/authz/permissions.guard';
import { RequirePermissions } from '../../core/authz/require-permissions.decorator';

import { AtsService, type JobPostingContent } from './ats.service';
import { CandidateDeletionService } from './candidate-deletion.service';
import { ApplicationView, CvParseView } from './dto/application.output';
import {
  CandidateEmployeeExitInput,
  CreateCandidateInput,
  CreateJobPostingInput,
  PublishHiringRequestInput,
  UpdateApplicationInput,
  UpdateJobPostingInput,
} from './dto/ats.inputs';
import {
  CandidateDetailView,
  CandidateHireView,
  CandidateView,
  DeletedCandidateView,
  JobPostingView,
  PublishedPostingView,
} from './dto/candidate.output';
import type { Application } from './entities/application.entity';
import type { Candidate } from './entities/candidate.entity';
import type { CvParse } from './entities/cv-parse.entity';
import type { JobPosting } from './entities/job-posting.entity';
import { OfferService } from './offer.service';

// The parse seam is a provider call that has not landed; when it does, the rows
// will carry `parsed`/`failed` and this view already passes them through.
const toCvParseView = (parse: CvParse | undefined): CvParseView | null =>
  parse
    ? {
        status: parse.status,
        provider: parse.provider,
        parsedAt: parse.parsedAt ? parse.parsedAt.toISOString() : null,
        score: parse.score === null ? null : Number(parse.score),
      }
    : null;

// The ATS operator surface: the candidate pool, applications and postings are
// Tethr-only (candidate:read/candidate:manage never reach client roles). The
// apply link carries the posting id as its signed context.
const STAGE_ORDER = ['screening', 'shortlisted', 'interviewing', 'offer', 'hired'] as const;
const stageRank = (stage: string): number => STAGE_ORDER.indexOf(stage as (typeof STAGE_ORDER)[number]);

@Resolver(() => CandidateView)
export class AtsResolver {
  constructor(
    private readonly ats: AtsService,
    private readonly formTokens: FormTokenService,
    private readonly deletion: CandidateDeletionService,
    private readonly offers: OfferService,
  ) {}

  // Before "Delete candidate": where each of their hires stands, so HR is told
  // up front when the person is an employee now.
  @Query(() => [CandidateHireView])
  @UseGuards(PermissionsGuard)
  @RequirePermissions(PERMISSIONS.candidateDelete)
  async candidateDeletionCheck(
    @Args('candidateId', { type: () => ID }) candidateId: string,
  ): Promise<CandidateHireView[]> {
    const hires = await this.deletion.checkDeletion(toId<CandidateId>(candidateId));
    return hires.map((hire) => ({ ...hire }));
  }

  // Removes the candidate and everything about them; an accepted offer's hire
  // is undone too while it is unused. A hire who is an employee now is refused,
  // with the reasons, unless keepEmployees: then their employee record stays,
  // made inactive with employeeExit if they are still active.
  @Mutation(() => DeletedCandidateView)
  @UseGuards(PermissionsGuard)
  @RequirePermissions(PERMISSIONS.candidateDelete)
  async deleteCandidate(
    @Args('candidateId', { type: () => ID }) candidateId: string,
    @Args('keepEmployees', { type: () => Boolean, nullable: true }) keepEmployees?: boolean | null,
    @Args('employeeExit', { type: () => CandidateEmployeeExitInput, nullable: true })
    employeeExit?: CandidateEmployeeExitInput | null,
  ): Promise<DeletedCandidateView> {
    const deleted = await this.deletion.deleteCandidate(toId<CandidateId>(candidateId), {
      keepEmployees: keepEmployees ?? false,
      exit: employeeExit
        ? {
            type: employeeExit.type as SeparationType,
            reason: employeeExit.reason.trim(),
            lastWorkingDay: employeeExit.lastWorkingDay as IsoDate,
          }
        : null,
    });
    return {
      removedEmployeeNumbers: [...deleted.removedEmployeeNumbers],
      keptEmployees: deleted.keptEmployees.map((employee) => ({ ...employee })),
    };
  }

  @Query(() => [CandidateView])
  @UseGuards(PermissionsGuard)
  @RequirePermissions(PERMISSIONS.candidateRead)
  async candidates(): Promise<CandidateView[]> {
    const [candidates, applications] = await Promise.all([
      this.ats.listCandidates(),
      this.ats.listApplications(),
    ]);
    const counts = new Map<string, number>();
    const stages = new Map<string, string>();
    for (const application of applications) {
      counts.set(application.candidateId, (counts.get(application.candidateId) ?? 0) + 1);
      // A candidate can apply to several roles; the list shows the stage they
      // have reached furthest, which is the one HR cares about.
      const current = stages.get(application.candidateId);
      if (current === undefined || stageRank(application.stage) > stageRank(current)) {
        stages.set(application.candidateId, application.stage);
      }
    }
    return candidates.map((candidate) =>
      this.toCandidateView(
        candidate,
        counts.get(candidate.id) ?? 0,
        stages.get(candidate.id) ?? null,
      ),
    );
  }

  @Query(() => CandidateDetailView)
  @UseGuards(PermissionsGuard)
  @RequirePermissions(PERMISSIONS.candidateRead)
  async candidate(@Args('id', { type: () => ID }) id: string): Promise<CandidateDetailView> {
    const candidate = await this.ats.getCandidate(toId(id));
    const applications = await this.ats.applicationsForCandidate(toId(candidate.id));
    const furthest = applications.reduce<string | null>(
      (best, application) =>
        best === null || stageRank(application.stage) > stageRank(best) ? application.stage : best,
      null,
    );
    return {
      ...this.toCandidateView(candidate, applications.length, furthest),
      applications: await this.toApplicationViews(applications),
    };
  }

  @Query(() => [JobPostingView])
  @UseGuards(PermissionsGuard)
  @RequirePermissions(PERMISSIONS.candidateRead)
  async jobPostings(): Promise<JobPostingView[]> {
    const postings = await this.ats.listPostings();
    // Live postings carry a fresh apply link so the postings page can show and
    // copy it. The form and the applicant counts are looked up once, not per
    // posting.
    const [formId, applicationCounts] = await Promise.all([
      postings.some((posting) => posting.isPublished)
        ? this.ats.applicationFormId()
        : Promise.resolve(null),
      this.ats.applicationCountsByPosting(postings.map((posting) => posting.id)),
    ]);
    return postings.map((posting) =>
      this.toPostingView(
        posting,
        formId && posting.isPublished
          ? `/apply/${this.formTokens.mint({
              formId,
              organizationId: toId(posting.organizationId),
              refId: posting.id,
            })}`
          : null,
        applicationCounts.get(posting.id) ?? 0,
      ),
    );
  }

  // Applications for one posting: what the shortlist builder ranks from.
  @Query(() => [ApplicationView])
  @UseGuards(PermissionsGuard)
  @RequirePermissions(PERMISSIONS.candidateRead)
  async postingApplications(
    @Args('jobPostingId', { type: () => ID }) jobPostingId: string,
  ): Promise<ApplicationView[]> {
    return this.toApplicationViews(await this.ats.applicationsForPosting(toId(jobPostingId)));
  }

  // Applications ready for scheduling (shortlisted / interviewing).
  @Query(() => [ApplicationView])
  @UseGuards(PermissionsGuard)
  @RequirePermissions(PERMISSIONS.candidateRead)
  async shortlistReadyApplications(): Promise<ApplicationView[]> {
    return this.toApplicationViews(await this.ats.shortlistReadyApplications());
  }

  // Publishes the client's request as a posting and returns the signed apply
  // link in one step — the operator's whole "go live" action.
  @Mutation(() => PublishedPostingView)
  @UseGuards(PermissionsGuard)
  @RequirePermissions(PERMISSIONS.hiringRequestManage)
  async publishHiringRequest(
    @Args('input') input: PublishHiringRequestInput,
  ): Promise<PublishedPostingView> {
    const posting = await this.ats.publishPostingFromRequest(
      toId<HiringRequestId>(input.hiringRequestId),
      input.organizationId ? toId<OrganizationId>(input.organizationId) : null,
    );
    return {
      jobPostingId: posting.id,
      title: posting.title,
      applyPath: await this.applyPathFor(posting),
    };
  }

  // Takes a live posting off the air without touching its request. Closing the
  // request does this automatically; this is the manual lever (and the only one
  // for a client-cancelled request, whose posting lives in Tethr's workspace).
  @Mutation(() => JobPostingView)
  @UseGuards(PermissionsGuard)
  @RequirePermissions(PERMISSIONS.hiringRequestManage)
  async unpublishJobPosting(
    @Args('postingId', { type: () => ID }) postingId: string,
  ): Promise<JobPostingView> {
    return this.postingView(await this.ats.unpublishPosting(toId<JobPostingId>(postingId)), null);
  }

  // Tethr HR posts a role directly, without a client's hiring request. Tethr
  // workspace only (the service asserts it); live postings switched on for the
  // website appear on the tethrhq.com careers page.
  @Mutation(() => JobPostingView)
  @UseGuards(PermissionsGuard)
  @RequirePermissions(PERMISSIONS.hiringRequestManage)
  async createJobPosting(@Args('input') input: CreateJobPostingInput): Promise<JobPostingView> {
    const posting = await this.ats.createDirectPosting({
      title: input.title,
      description: input.description ?? null,
      tagline: input.tagline ?? null,
      responsibilities: input.responsibilities ?? [],
      requirements: input.requirements ?? [],
      note: input.note ?? null,
      employmentType: (input.employmentType ?? null) as JobEmploymentType | null,
      location: input.location ?? null,
      department: input.department ?? null,
      salaryMin: input.salaryMin ?? null,
      salaryMax: input.salaryMax ?? null,
      salaryCurrency: input.salaryCurrency ?? null,
      salaryPeriod: (input.salaryPeriod ?? null) as JobSalaryPeriod | null,
      publishSalaryRange: input.publishSalaryRange ?? true,
      listedOnWebsite: input.listedOnWebsite ?? true,
      closesOn: input.closesOn ?? null,
      applyUrl: input.applyUrl ?? null,
      hireIntoOrganizationId: input.hireIntoOrganizationId
        ? toId<OrganizationId>(input.hireIntoOrganizationId)
        : null,
      publish: input.publish ?? true,
    });
    return this.postingView(posting, posting.isPublished ? await this.applyPathFor(posting) : null);
  }

  // Edits what a posting advertises. Only the fields sent are changed.
  @Mutation(() => JobPostingView)
  @UseGuards(PermissionsGuard)
  @RequirePermissions(PERMISSIONS.hiringRequestManage)
  async updateJobPosting(@Args('input') input: UpdateJobPostingInput): Promise<JobPostingView> {
    const { postingId, ...fields } = input;
    const changes = Object.fromEntries(
      Object.entries(fields).filter(([, value]) => value !== undefined),
    ) as Partial<JobPostingContent>;
    const posting = await this.ats.updatePostingContent(toId<JobPostingId>(postingId), changes);
    return this.postingView(posting, posting.isPublished ? await this.applyPathFor(posting) : null);
  }

  // Puts a direct posting back on the air after it was unpublished.
  @Mutation(() => JobPostingView)
  @UseGuards(PermissionsGuard)
  @RequirePermissions(PERMISSIONS.hiringRequestManage)
  async publishJobPosting(
    @Args('postingId', { type: () => ID }) postingId: string,
  ): Promise<JobPostingView> {
    const posting = await this.ats.publishDirectPosting(toId<JobPostingId>(postingId));
    return this.postingView(posting, await this.applyPathFor(posting));
  }

  // Live posting state for a request (null when it was never published), so the
  // operator panel shows the truth after a reload — the signed apply link is
  // re-minted from the posting, never stored.
  @Query(() => JobPostingView, { nullable: true })
  @UseGuards(PermissionsGuard)
  @RequirePermissions(PERMISSIONS.hiringRequestManage)
  async postingForRequest(
    @Args('hiringRequestId', { type: () => ID }) hiringRequestId: string,
  ): Promise<JobPostingView | null> {
    const posting = await this.ats.getPostingForRequest(toId<HiringRequestId>(hiringRequestId));
    if (!posting) {
      return null;
    }
    return this.postingView(posting, posting.isPublished ? await this.applyPathFor(posting) : null);
  }

  private async applyPathFor(posting: JobPosting): Promise<string> {
    const { formId } = await this.ats.applicationFormForPosting(toId<JobPostingId>(posting.id));
    const token = this.formTokens.mint({
      formId,
      organizationId: toId(posting.organizationId),
      refId: posting.id,
    });
    return `/apply/${token}`;
  }

  @Mutation(() => CandidateView)
  @UseGuards(PermissionsGuard)
  @RequirePermissions(PERMISSIONS.candidateManage)
  async createCandidate(@Args('input') input: CreateCandidateInput): Promise<CandidateView> {
    const candidate = await this.ats.createCandidate({
      fullName: input.fullName,
      email: input.email,
      phone: input.phone ?? null,
      linkedin: input.linkedin ?? null,
      portfolio: input.portfolio ?? null,
      source: 'manual',
    });
    return this.toCandidateView(candidate, 0, null);
  }

  @Mutation(() => ApplicationView)
  @UseGuards(PermissionsGuard)
  @RequirePermissions(PERMISSIONS.candidateManage)
  async updateApplication(
    @Args('input') input: UpdateApplicationInput,
  ): Promise<ApplicationView> {
    const application = await this.ats.updateApplication({
      applicationId: input.applicationId,
      stage: input.stage as Application['stage'] | undefined,
      outcome: input.outcome as Application['outcome'] | undefined,
      onHold: input.onHold,
      holdReason: input.holdReason,
      manualRating: input.manualRating,
      notes: input.notes,
    });
    const [view] = await this.toApplicationViews([application]);
    return view;
  }

  private toCandidateView(
    candidate: Candidate,
    applicationCount: number,
    stage: string | null,
  ): CandidateView {
    return {
      id: candidate.id,
      fullName: candidate.fullName,
      email: candidate.email,
      phone: candidate.phone,
      linkedin: candidate.linkedin,
      portfolio: candidate.portfolio,
      source: candidate.source,
      createdAt: candidate.createdAt.toISOString(),
      applicationCount,
      stage,
    };
  }

  private async toApplicationViews(applications: readonly Application[]): Promise<ApplicationView[]> {
    const [postingsById, candidatesById, withResume, cvParses] = await Promise.all([
      this.ats.postingsByIds(applications.map((application) => application.jobPostingId)),
      this.ats.candidatesByIds(applications.map((application) => application.candidateId)),
      this.ats.resumePresenceByCandidateIds(
        applications.map((application) => application.candidateId),
      ),
      this.ats.cvParseByCandidateIds(applications.map((application) => application.candidateId)),
    ]);
    const offerCurrencies = await this.offers.offerCurrenciesFor(
      [...postingsById.values()].map((posting) => posting.sourceOrganizationId),
    );
    const views: ApplicationView[] = [];
    for (const application of applications) {
      const posting = postingsById.get(application.jobPostingId);
      views.push({
        id: application.id,
        candidateId: application.candidateId,
        candidateName: candidatesById.get(application.candidateId)?.fullName ?? 'Unknown candidate',
        jobPostingId: application.jobPostingId,
        jobPostingTitle: posting?.title ?? 'Unknown role',
        stage: application.stage,
        outcome: application.outcome,
        onHold: application.onHold,
        holdReason: application.holdReason,
        expectedSalary:
          application.expectedSalary === null ? null : Number(application.expectedSalary),
        salaryCurrency: application.salaryCurrency,
        offerCurrency: (posting && offerCurrencies.get(posting.sourceOrganizationId)) ?? 'USD',
        currentSalary: application.currentSalary === null ? null : Number(application.currentSalary),
        currentTitle: application.currentTitle,
        yearsExperience: application.yearsExperience,
        location: application.location,
        skills: application.skills,
        coverNote: application.coverNote,
        manualRating: application.manualRating,
        notes: application.notes,
        hasResume: withResume.has(application.candidateId),
        cvParse: toCvParseView(cvParses.get(application.candidateId)),
        createdAt: application.createdAt.toISOString(),
      });
    }
    return views;
  }

  // One posting with its applicant count, for the mutations and single reads.
  private async postingView(
    posting: JobPosting,
    applyPath: string | null,
  ): Promise<JobPostingView> {
    const counts = await this.ats.applicationCountsByPosting([posting.id]);
    return this.toPostingView(posting, applyPath, counts.get(posting.id) ?? 0);
  }

  private toPostingView(
    posting: JobPosting,
    applyPath: string | null,
    applicationCount: number,
  ): JobPostingView {
    return {
      id: posting.id,
      title: posting.title,
      slug: posting.slug,
      isPublished: posting.isPublished,
      postedAt: posting.postedAt?.toISOString() ?? null,
      closesOn: posting.closesOn,
      salaryMin: posting.salaryMin === null ? null : Number(posting.salaryMin),
      salaryMax: posting.salaryMax === null ? null : Number(posting.salaryMax),
      salaryCurrency: posting.salaryCurrency,
      sourceHiringRequestId: posting.sourceHiringRequestId,
      sourceOrganizationId: posting.sourceOrganizationId,
      description: posting.description,
      tagline: posting.tagline,
      responsibilities: posting.responsibilities,
      requirements: posting.requirements,
      note: posting.note,
      employmentType: posting.employmentType,
      location: posting.location,
      department: posting.department,
      salaryPeriod: posting.salaryPeriod,
      publishSalaryRange: posting.publishSalaryRange,
      listedOnWebsite: posting.listedOnWebsite,
      applyUrl: posting.applyUrl,
      applyPath,
      applicationCount,
    };
  }
}
