import {
  toId,
  type CandidateId,
  type EmployeeId,
  type HiringRequestId,
  type IsoDate,
  type OrganizationId,
  type SeparationType,
  type UserId,
} from '@hrms/shared';
import { Injectable, Logger } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, In, type EntityManager } from 'typeorm';

import { ConflictError, NotFoundError, ValidationFailedError } from '../../common/errors';
import { AuditService } from '../../core/audit/audit.service';
import { PERMISSIONS } from '../../core/authz/permissions';
import { StorageService } from '../../core/documents/storage.service';
import { DomainEventPublisher } from '../../core/events/domain-event-publisher.service';
import { PlatformScopeService } from '../../core/tenancy/platform-scope.service';
import { TenantContextService } from '../../core/tenancy/tenant-context.service';
import { EmployeeService, type HireStanding } from '../employee/employee.service';
import { FormsService } from '../forms/forms.service';

import { Application } from './entities/application.entity';
import { CandidateDocument } from './entities/candidate-document.entity';
import { Candidate } from './entities/candidate.entity';
import { CvParse } from './entities/cv-parse.entity';
import { InterviewFeedbackSkill } from './entities/interview-feedback-skill.entity';
import { InterviewFeedback } from './entities/interview-feedback.entity';
import { InterviewPanelMember } from './entities/interview-panel-member.entity';
import { Interview } from './entities/interview.entity';
import { JobPosting } from './entities/job-posting.entity';
import { Offer } from './entities/offer.entity';
import { ShortlistEntry } from './entities/shortlist-entry.entity';
import { RecruitmentService } from './recruitment.service';

const HIRE_UNDONE_REASON = 'The candidate was deleted before they started.';

// Why a hire who is a real employee is leaving, when deleting their candidate
// record makes them inactive.
export type EmployeeExit = {
  readonly type: SeparationType;
  readonly reason: string;
  readonly lastWorkingDay: IsoDate;
};

export type DeleteCandidateOptions = {
  // When a hire is a real employee: keep their employee record (made inactive
  // with `exit` if they are still active) instead of refusing the delete.
  readonly keepEmployees: boolean;
  readonly exit: EmployeeExit | null;
};

// An employee record that stays when their candidate record is deleted.
export type KeptEmployee = {
  readonly employeeNumber: string;
  readonly fullName: string;
  readonly exitType: SeparationType | null;
};

export type DeletedCandidate = {
  // Employee IDs of hires that were undone (they are free to be given out again).
  readonly removedEmployeeNumbers: readonly string[];
  readonly keptEmployees: readonly KeptEmployee[];
};

// What deleting the candidate would do to each of their hires. unused: undone
// with them. active: a real employee, who must be made inactive. inactive: a
// real employee already inactive, whose record just stays.
export type CandidateHireStanding = 'unused' | 'active' | 'inactive';

export type CandidateHire = KeptEmployee & {
  readonly standing: CandidateHireStanding;
};

type Hire = {
  readonly offer: Offer;
  readonly employeeId: EmployeeId;
  readonly employerId: OrganizationId;
  readonly hiringRequestId: HiringRequestId | null;
};

type HireOutcome =
  | { readonly kind: 'gone' }
  | { readonly kind: 'removed'; readonly employeeNumber: string }
  | { readonly kind: 'kept'; readonly employee: KeptEmployee };

const standingOf = (hire: HireStanding): CandidateHireStanding => {
  if (hire.reasons.length === 0) return 'unused';
  return hire.employmentStatus === 'terminated' ? 'inactive' : 'active';
};

// "Delete candidate" on the hiring board. Removes everything recruitment holds
// for the person, in one transaction. If they had accepted an offer, the hire is
// undone too while it is unused: the employee module asks every module that
// could hold records for them (check-ins, leave, payslips, a signed contract).
// A hire that is a real employee is never removed: with keepEmployees their
// record stays (made inactive, with the reason HR gave, if still active);
// without it the delete is refused. Onboarding then removes its cases, forms
// and the portal login of undone hires from the candidate.deleted event.
@Injectable()
export class CandidateDeletionService {
  private readonly logger = new Logger(CandidateDeletionService.name);

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly tenantContext: TenantContextService,
    private readonly platformScope: PlatformScopeService,
    private readonly employees: EmployeeService,
    private readonly recruitment: RecruitmentService,
    private readonly forms: FormsService,
    private readonly storage: StorageService,
    private readonly publisher: DomainEventPublisher,
    private readonly audit: AuditService,
  ) {}

  // Read-only: where each of the candidate's hires stands, so HR is told before
  // deleting that the person is an employee now.
  async checkDeletion(candidateId: CandidateId): Promise<CandidateHire[]> {
    await this.platformScope.assertOperator(PERMISSIONS.candidateDelete);
    const organizationId = this.tenantContext.getOrganizationId();
    return this.dataSource.transaction(async (manager) => {
      const { hires } = await this.load(candidateId, organizationId, manager, false);
      const result: CandidateHire[] = [];
      for (const hire of hires) {
        const standing = await this.inEmployer(
          hire,
          'candidate deletion checks a hire',
          () => this.employees.hireStanding(hire.employeeId, manager),
          manager,
        );
        if (!standing) continue;
        result.push({
          employeeNumber: standing.employeeNumber,
          fullName: standing.fullName,
          exitType: standing.exitType,
          standing: standingOf(standing),
        });
      }
      return result;
    });
  }

  async deleteCandidate(
    candidateId: CandidateId,
    options: DeleteCandidateOptions = { keepEmployees: false, exit: null },
  ): Promise<DeletedCandidate> {
    const operator = await this.platformScope.assertOperator(PERMISSIONS.candidateDelete);
    const organizationId = this.tenantContext.getOrganizationId();

    const { removedEmployeeNumbers, keptEmployees, storageKeys } = await this.dataSource.transaction(
      async (manager) => {
        const { candidate, applications, offers, employerOf, hires } = await this.load(
          candidateId,
          organizationId,
          manager,
          true,
        );

        // Settle each hire first: a refusal here rolls everything back.
        const removed: string[] = [];
        const kept: KeptEmployee[] = [];
        const keptOfferIds = new Set<string>();
        for (const hire of hires) {
          const outcome = await this.settleHire(hire, options, operator.userId, manager);
          if (outcome.kind === 'removed') removed.push(outcome.employeeNumber);
          if (outcome.kind === 'kept') {
            kept.push(outcome.employee);
            keptOfferIds.add(hire.offer.id);
          }
        }

        const keys = await this.deleteRecruitmentRecords(
          candidate,
          applications,
          offers,
          organizationId,
          manager,
        );

        await this.publisher.publishWithin(manager, {
          name: 'candidate.deleted',
          payload: {
            candidateId,
            offers: offers.flatMap((offer) => {
              const employerId = employerOf(offer);
              return employerId
                ? [
                    {
                      offerId: offer.id,
                      employerOrganizationId: employerId,
                      hiredEmployeeId: offer.hiredEmployeeId
                        ? toId<EmployeeId>(offer.hiredEmployeeId)
                        : null,
                      employeeKept: keptOfferIds.has(offer.id),
                    },
                  ]
                : [];
            }),
            deletedByUserId: operator.userId,
          },
        });
        await this.audit.record(
          {
            action: 'delete',
            resourceType: 'candidate',
            resourceId: candidateId,
            before: {
              source: candidate.source,
              applications: applications.length,
              offers: offers.length,
            },
            metadata: {
              removedEmployeeNumbers: removed,
              keptEmployeeNumbers: kept.map((employee) => employee.employeeNumber),
            },
          },
          manager,
        );
        return { removedEmployeeNumbers: removed, keptEmployees: kept, storageKeys: keys };
      },
    );

    // Files go once the rows are committed; a file left behind is logged, not fatal.
    for (const storageKey of new Set(storageKeys)) {
      await this.storage.deleteObject(storageKey).catch((error: unknown) => {
        this.logger.warn(
          `Could not delete a file of deleted candidate ${candidateId}: ${
            error instanceof Error ? error.message : 'unknown'
          }`,
        );
      });
    }
    return { removedEmployeeNumbers, keptEmployees };
  }

  // In the employer's workspace, inside the deleting transaction: undo an
  // unused hire (and reopen the requisition it filled), or keep a real
  // employee, making them inactive when they still are active.
  private settleHire(
    hire: Hire,
    options: DeleteCandidateOptions,
    userId: UserId,
    manager: EntityManager,
  ): Promise<HireOutcome> {
    return this.inEmployer(
      hire,
      'candidate deletion settles a hire',
      async (): Promise<HireOutcome> => {
        const standing = await this.employees.hireStanding(hire.employeeId, manager);
        if (standing && standing.reasons.length > 0) {
          return { kind: 'kept', employee: await this.keepEmployee(hire, standing, options, userId, manager) };
        }
        // Already gone (an earlier clean-up) leaves nothing to undo for this hire.
        const employeeNumber = standing
          ? (await this.employees.removeUnusedHire(hire.employeeId, HIRE_UNDONE_REASON, manager))
              .employeeNumber
          : null;
        if (hire.hiringRequestId) {
          await this.recruitment.reopenAfterUndoneHire({
            hiringRequestId: hire.hiringRequestId,
            updatedByUserId: userId,
            manager,
          });
        }
        return employeeNumber ? { kind: 'removed', employeeNumber } : { kind: 'gone' };
      },
      manager,
    );
  }

  private async keepEmployee(
    hire: Hire,
    standing: HireStanding,
    options: DeleteCandidateOptions,
    userId: UserId,
    manager: EntityManager,
  ): Promise<KeptEmployee> {
    if (!options.keepEmployees) {
      throw new ConflictError(
        `${standing.fullName} is an employee now, so their employee record can't be deleted. ${standing.reasons.join(' ')}`,
        { employeeNumber: standing.employeeNumber, reasons: standing.reasons },
      );
    }
    const kept = {
      employeeNumber: standing.employeeNumber,
      fullName: standing.fullName,
      exitType: standing.exitType,
    };
    if (standing.employmentStatus === 'terminated') return kept;
    const exit = options.exit;
    if (!exit) {
      throw new ValidationFailedError(
        `${standing.fullName} is an active employee. Say why they are leaving to make them inactive.`,
        { employeeNumber: standing.employeeNumber },
      );
    }
    await this.employees.separate(
      {
        employeeId: hire.employeeId,
        type: exit.type,
        effectiveDate: exit.lastWorkingDay,
        reason: exit.reason,
        reasonForLeaving: exit.reason,
        initiatedByUserId: userId,
      },
      manager,
    );
    return { ...kept, exitType: exit.type };
  }

  private inEmployer<TResult>(
    hire: Hire,
    purpose: string,
    work: () => Promise<TResult>,
    manager: EntityManager,
  ): Promise<TResult> {
    return this.platformScope.switchTo(
      {
        organizationId: hire.employerId,
        purpose,
        resourceType: 'offer',
        resourceId: hire.offer.id,
      },
      work,
      manager,
    );
  }

  // The candidate with their applications, offers and the hires behind them.
  private async load(
    candidateId: CandidateId,
    organizationId: OrganizationId,
    manager: EntityManager,
    lockForDelete: boolean,
  ) {
    const candidate = await manager.findOne(Candidate, {
      where: { id: candidateId, organizationId },
      ...(lockForDelete ? { lock: { mode: 'pessimistic_write' as const } } : {}),
    });
    if (!candidate) {
      throw new NotFoundError('Candidate not found', { id: candidateId });
    }
    const applications = await manager.find(Application, {
      where: { candidateId, organizationId },
    });
    const applicationIds = applications.map((application) => application.id);
    const offers = applicationIds.length
      ? await manager.find(Offer, { where: { applicationId: In(applicationIds), organizationId } })
      : [];
    const postings = await this.postingsOf(applications, organizationId, manager);
    const postingOf = (offer: Offer): JobPosting | undefined => {
      const application = applications.find((item) => item.id === offer.applicationId);
      return application ? postings.get(application.jobPostingId) : undefined;
    };
    const employerOf = (offer: Offer): OrganizationId | null => {
      const posting = postingOf(offer);
      return posting ? toId<OrganizationId>(posting.sourceOrganizationId) : null;
    };
    const hires: Hire[] = offers.flatMap((offer) => {
      const employerId = employerOf(offer);
      if (offer.status !== 'accepted' || !offer.hiredEmployeeId || !employerId) return [];
      const hiringRequestId = postingOf(offer)?.sourceHiringRequestId;
      return [
        {
          offer,
          employeeId: toId<EmployeeId>(offer.hiredEmployeeId),
          employerId,
          hiringRequestId: hiringRequestId ? toId<HiringRequestId>(hiringRequestId) : null,
        },
      ];
    });
    return { candidate, applications, offers, employerOf, hires };
  }

  // Recruitment's own rows for the candidate, children first. Returns the
  // storage keys of their files (CV and form uploads) to delete after commit.
  private async deleteRecruitmentRecords(
    candidate: Candidate,
    applications: readonly Application[],
    offers: readonly Offer[],
    organizationId: OrganizationId,
    manager: EntityManager,
  ): Promise<string[]> {
    const applicationIds = applications.map((application) => application.id);
    const interviews = applicationIds.length
      ? await manager.find(Interview, { where: { applicationId: In(applicationIds), organizationId } })
      : [];
    const interviewIds = interviews.map((interview) => interview.id);
    const feedback = interviewIds.length
      ? await manager.find(InterviewFeedback, {
          where: { interviewId: In(interviewIds), organizationId },
        })
      : [];
    const documents = await manager.find(CandidateDocument, {
      where: { candidateId: candidate.id, organizationId },
    });

    const remove = async (entity: new () => object, column: string, ids: readonly string[]) => {
      if (ids.length) await manager.delete(entity, { [column]: In([...ids]), organizationId });
    };
    await remove(InterviewFeedbackSkill, 'feedbackId', feedback.map((row) => row.id));
    await remove(InterviewFeedback, 'id', feedback.map((row) => row.id));
    await remove(InterviewPanelMember, 'interviewId', interviewIds);
    await remove(Interview, 'id', interviewIds);
    await remove(ShortlistEntry, 'applicationId', applicationIds);
    await remove(CvParse, 'candidateDocumentId', documents.map((row) => row.id));
    await remove(CandidateDocument, 'id', documents.map((row) => row.id));
    await remove(Offer, 'id', offers.map((offer) => offer.id));
    await remove(Application, 'id', applicationIds);
    const formKeys = await this.forms.deleteSubmissions(
      applications.flatMap((application) =>
        application.formSubmissionId ? [application.formSubmissionId] : [],
      ),
      manager,
    );
    await manager.delete(Candidate, { id: candidate.id, organizationId });
    return [...documents.map((row) => row.storageKey), ...formKeys];
  }

  private async postingsOf(
    applications: readonly Application[],
    organizationId: OrganizationId,
    manager: EntityManager,
  ): Promise<Map<string, JobPosting>> {
    const postingIds = [...new Set(applications.map((application) => application.jobPostingId))];
    const postings = postingIds.length
      ? await manager.find(JobPosting, { where: { id: In(postingIds), organizationId } })
      : [];
    return new Map(postings.map((posting) => [posting.id, posting]));
  }
}
