import {
  toId,
  type CandidateId,
  type EmployeeId,
  type HiringRequestId,
  type OrganizationId,
  type UserId,
} from '@hrms/shared';
import { Injectable, Logger } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, In, type EntityManager } from 'typeorm';

import { NotFoundError } from '../../common/errors';
import { AuditService } from '../../core/audit/audit.service';
import { PERMISSIONS } from '../../core/authz/permissions';
import { StorageService } from '../../core/documents/storage.service';
import { DomainEventPublisher } from '../../core/events/domain-event-publisher.service';
import { PlatformScopeService } from '../../core/tenancy/platform-scope.service';
import { TenantContextService } from '../../core/tenancy/tenant-context.service';
import { EmployeeService } from '../employee/employee.service';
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

export type DeletedCandidate = {
  // Employee IDs of hires that were undone (they are free to be given out again).
  readonly removedEmployeeNumbers: readonly string[];
};

// "Delete candidate" on the hiring board. Removes everything recruitment holds
// for the person, in one transaction. If they had accepted an offer, the hire is
// undone too, but only while it is unused: the employee module asks every module
// that could hold records for them (check-ins, leave, payslips, a signed
// contract) and any refusal rolls the whole delete back. Onboarding then removes
// its cases, forms and the portal login from the candidate.deleted event.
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

  async deleteCandidate(candidateId: CandidateId): Promise<DeletedCandidate> {
    const operator = await this.platformScope.assertOperator(PERMISSIONS.candidateDelete);
    const organizationId = this.tenantContext.getOrganizationId();

    const { removedEmployeeNumbers, storageKeys } = await this.dataSource.transaction(
      async (manager) => {
        const candidate = await manager.findOne(Candidate, {
          where: { id: candidateId, organizationId },
          lock: { mode: 'pessimistic_write' },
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
        const employerOf = (offer: Offer): OrganizationId | null => {
          const application = applications.find((item) => item.id === offer.applicationId);
          const posting = application ? postings.get(application.jobPostingId) : undefined;
          return posting ? toId<OrganizationId>(posting.sourceOrganizationId) : null;
        };

        // Undo each hire first: a refusal here rolls everything back.
        const removed: string[] = [];
        for (const offer of offers) {
          if (offer.status !== 'accepted' || !offer.hiredEmployeeId) continue;
          const employerId = employerOf(offer);
          if (!employerId) continue;
          const application = applications.find((item) => item.id === offer.applicationId);
          const posting = application ? postings.get(application.jobPostingId) : undefined;
          const number = await this.undoHire(
            {
              offerId: offer.id,
              employeeId: toId<EmployeeId>(offer.hiredEmployeeId),
              employerId,
              hiringRequestId: posting?.sourceHiringRequestId
                ? toId<HiringRequestId>(posting.sourceHiringRequestId)
                : null,
              userId: operator.userId,
            },
            manager,
          );
          if (number) removed.push(number);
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
            metadata: { removedEmployeeNumbers: removed },
          },
          manager,
        );
        return { removedEmployeeNumbers: removed, storageKeys: keys };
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
    return { removedEmployeeNumbers };
  }

  // In the employer's workspace, inside the deleting transaction: remove the
  // unused employee record and reopen the requisition the hire had filled.
  private async undoHire(
    hire: {
      readonly offerId: string;
      readonly employeeId: EmployeeId;
      readonly employerId: OrganizationId;
      readonly hiringRequestId: HiringRequestId | null;
      readonly userId: UserId;
    },
    manager: EntityManager,
  ): Promise<string | null> {
    return this.platformScope.switchTo(
      {
        organizationId: hire.employerId,
        purpose: 'candidate deletion undoes an unused hire',
        resourceType: 'offer',
        resourceId: hire.offerId,
      },
      async () => {
        let employeeNumber: string | null = null;
        try {
          ({ employeeNumber } = await this.employees.removeUnusedHire(
            hire.employeeId,
            HIRE_UNDONE_REASON,
            manager,
          ));
        } catch (error) {
          // Already gone (an earlier clean-up): nothing to undo for this hire.
          if (!(error instanceof NotFoundError)) throw error;
        }
        if (hire.hiringRequestId) {
          await this.recruitment.reopenAfterUndoneHire({
            hiringRequestId: hire.hiringRequestId,
            updatedByUserId: hire.userId,
            manager,
          });
        }
        return employeeNumber;
      },
      manager,
    );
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
