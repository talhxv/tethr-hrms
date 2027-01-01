import {
  addIsoDays,
  toId,
  type ApplicationId,
  type EmploymentBasis,
  type EmployeeId,
  type HiringRequestId,
  type OrganizationId,
  type PositionId,
  type UserId,
} from '@hrms/shared';
import { Inject, Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, type EntityManager, type FindOptionsWhere } from 'typeorm';

import { ConflictError, NotFoundError, ValidationFailedError } from '../../common/errors';
import { AuthService } from '../../core/auth/auth.service';
import { AuthorizationService } from '../../core/authz/authz.service';
import { PERMISSIONS } from '../../core/authz/permissions';
import { DomainEventPublisher } from '../../core/events/domain-event-publisher.service';
import { PlatformScopeService } from '../../core/tenancy/platform-scope.service';
import { TenantContextService } from '../../core/tenancy/tenant-context.service';
import { TenantScopedRepository } from '../../core/tenancy/tenant-scoped.repository';
import { AssignmentService } from '../assignment/assignment.service';
import { EmployeeService } from '../employee/employee.service';
import { OrganizationService } from '../organization/organization.service';
import { PositionService } from '../position/position.service';

import {
  APPLICATION_REPOSITORY,
  CANDIDATE_REPOSITORY,
  JOB_POSTING_REPOSITORY,
  OFFER_REPOSITORY,
} from './ats.tokens';
import { Application } from './entities/application.entity';
import { Candidate } from './entities/candidate.entity';
import { HiringRequest } from './entities/hiring-request.entity';
import { JobPosting } from './entities/job-posting.entity';
import { Offer } from './entities/offer.entity';
import { RecruitmentService } from './recruitment.service';

export type CreateOfferData = {
  readonly applicationId: string;
  readonly baseSalary: number;
  // Optional: an offer is made in its employer's currency. When sent, it must
  // match that currency (an old page still offering a choice is refused).
  readonly salaryCurrency?: string | null;
  readonly startDate: string;
  readonly probationDays?: number | null;
  readonly noticePeriodDays?: number | null;
  readonly employmentBasis?: EmploymentBasis | null;
  readonly partTimeStartDate?: string | null;
  readonly partTimeEndDate?: string | null;
  readonly equivalentMonthlySalary?: number | null;
  readonly extras?: readonly { readonly label: string; readonly value: string }[];
  readonly notes?: string | null;
};

export type OfferRecord = {
  readonly offer: Offer;
  readonly application: Application;
  readonly candidate: Candidate | null;
  readonly posting: JobPosting | null;
};

export type AcceptedOffer = OfferRecord & { readonly employeeId: string };

// The currency an employer's offers are made in: the workspace's default
// currency (PKR for Tethr, USD for client workspaces). USD when it is unset.
export const offerCurrencyOf = (defaultCurrency: string | null | undefined): string => {
  const code = defaultCurrency?.trim().toUpperCase() ?? '';
  return /^[A-Z]{3}$/.test(code) ? code : 'USD';
};

// Offers and the hire. Acceptance creates the employee through the existing
// EmployeeService — but in the CLIENT's workspace (the posting's source), which
// is exactly the deliberate cross-tenant write the platform scope exists for.
@Injectable()
export class OfferService {
  constructor(
    @Inject(OFFER_REPOSITORY) private readonly offers: TenantScopedRepository<Offer>,
    @Inject(APPLICATION_REPOSITORY)
    private readonly applications: TenantScopedRepository<Application>,
    @Inject(CANDIDATE_REPOSITORY) private readonly candidates: TenantScopedRepository<Candidate>,
    @Inject(JOB_POSTING_REPOSITORY) private readonly postings: TenantScopedRepository<JobPosting>,
    private readonly employees: EmployeeService,
    private readonly positions: PositionService,
    private readonly assignments: AssignmentService,
    private readonly publisher: DomainEventPublisher,
    private readonly recruitment: RecruitmentService,
    private readonly platformScope: PlatformScopeService,
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly tenantContext: TenantContextService,
    private readonly organizations: OrganizationService,
    private readonly auth: AuthService,
    private readonly authorization: AuthorizationService,
  ) {}

  // Each employer's offer currency, by organization ID. HR does not pick it:
  // Tethr hires are paid in PKR and client placements in USD, as each
  // workspace's default currency says.
  async offerCurrenciesFor(employerIds: readonly string[]): Promise<Map<string, string>> {
    const entries = await Promise.all(
      [...new Set(employerIds)].map(async (id) => {
        const employer = await this.organizations.getById(toId<OrganizationId>(id));
        return [id, offerCurrencyOf(employer?.defaultCurrency)] as const;
      }),
    );
    return new Map(entries);
  }

  // Whether the new hire's portal can sign them in with this email. The
  // portal login is the employer workspace's login for the email, so one that
  // already belongs to an employee there (current, or former with the login
  // switched off) cannot be it, and neither can a staff login that was
  // switched off: the offer would carry no portal link. (A portal login
  // switched off with an earlier offer is switched back on for this one.)
  // Returns what to tell HR, or null when the email is free. Onboarding asks
  // the same before it drafts an offer. Callers have passed the operator
  // guard; this only reads.
  async portalEmailConflict(email: string, employerId: OrganizationId): Promise<string | null> {
    return this.tenantContext.run(
      { organizationId: employerId, userId: this.tenantContext.getUserId() },
      async () => {
        const login = await this.auth.findUserByEmail(email);
        if (!login) return null;
        if (!login.employeeId && login.status !== 'disabled') return null;
        const employer = await this.organizations.getById(employerId);
        const employerName = employer?.displayName ?? employer?.legalName ?? 'this employer';
        if (!login.employeeId) {
          const portalOnly = await this.authorization.holdsOnlySystemRole(
            toId<UserId>(login.id),
            'preHire',
          );
          return portalOnly
            ? null
            : `This email belongs to a staff login at ${employerName} that is switched off, so the offer can’t get a portal link. Use a different email for this candidate.`;
        }
        const employee = await this.employees.getById(login.employeeId).catch(() => null);
        const number = employee?.employeeNumber;
        return login.status === 'disabled'
          ? `This email belongs to ${number ? `former employee ${number}` : 'a former employee'} at ${employerName}, whose login is switched off, so the offer can’t get a portal link. Use a different email for this candidate.`
          : `This email already signs in to ${employerName} as ${number ? `employee ${number}` : 'an employee'}, so the offer can’t get a portal link. Use a different email for this candidate.`;
      },
    );
  }

  async createOffer(input: CreateOfferData): Promise<OfferRecord> {
    const application = await this.applications.findById(input.applicationId);
    if (!application) {
      throw new NotFoundError('Application not found', { id: input.applicationId });
    }
    const posting = await this.postings.findById(application.jobPostingId);
    if (!posting) {
      throw new NotFoundError('Job posting not found', { id: application.jobPostingId });
    }
    const salaryCurrency =
      (await this.offerCurrenciesFor([posting.sourceOrganizationId])).get(
        posting.sourceOrganizationId,
      ) ?? 'USD';
    const askedCurrency = input.salaryCurrency?.trim().toUpperCase();
    if (askedCurrency && askedCurrency !== salaryCurrency) {
      throw new ValidationFailedError(
        `Offers for this employer are made in ${salaryCurrency}. Reload the page and enter the monthly salary in ${salaryCurrency}.`,
      );
    }
    const existing = await this.offers.find({ where: { applicationId: input.applicationId } });
    if (existing.some((offer) => offer.status === 'draft' || offer.status === 'sent')) {
      throw new ConflictError('This application already has an active offer');
    }
    // An accepted offer is a hire: its onboarding carries on from that offer.
    // A second one would open a second onboarding and send a second letter.
    if (existing.some((offer) => offer.status === 'accepted')) {
      throw new ConflictError(
        'They have already accepted an offer for this application. Their onboarding carries on from that offer.',
      );
    }
    if (input.baseSalary <= 0) {
      throw new ValidationFailedError('Base salary must be positive');
    }
    const createdByUserId = this.tenantContext.getUserId();
    if (!createdByUserId) {
      throw new ValidationFailedError('A signed-in member of staff must create the offer.');
    }
    // Refused here, before the offer exists, so no Gmail draft goes out
    // without its portal link and there is nothing to withdraw afterwards.
    const candidate = await this.candidates.findById(application.candidateId);
    if (!candidate) {
      throw new NotFoundError('Candidate not found', { id: application.candidateId });
    }
    const employerId = toId<OrganizationId>(posting.sourceOrganizationId);
    if (employerId !== this.tenantContext.getOrganizationId()) {
      await this.platformScope.assertOperator(PERMISSIONS.candidateManage);
    }
    const emailTaken = await this.portalEmailConflict(candidate.email, employerId);
    if (emailTaken) throw new ValidationFailedError(emailTaken);
    const organizationId = this.tenantContext.getOrganizationId();
    const offer = await this.dataSource.transaction(async (manager) => {
      const saved = await manager.save(
        manager.create(Offer, {
          organizationId,
          applicationId: input.applicationId,
          baseSalary: input.baseSalary.toFixed(2),
          salaryCurrency,
          startDate: input.startDate,
          probationDays: input.probationDays ?? null,
          noticePeriodDays: input.noticePeriodDays ?? null,
          employmentBasis: input.employmentBasis ?? 'fullTime',
          partTimeStartDate:
            input.employmentBasis === 'partTime' ? (input.partTimeStartDate ?? null) : null,
          partTimeEndDate:
            input.employmentBasis === 'partTime' ? (input.partTimeEndDate ?? null) : null,
          equivalentMonthlySalary:
            input.equivalentMonthlySalary && input.equivalentMonthlySalary > 0
              ? input.equivalentMonthlySalary.toFixed(2)
              : null,
          extras: [...(input.extras ?? [])],
          status: 'draft',
          sentAt: null,
          respondedAt: null,
          hiredEmployeeId: null,
          notes: input.notes ?? null,
        }),
      );
      // Creating an offer prepares (but does not send) its Gmail draft. The
      // offer remains draft until HR sends the email and confirms that below.
      await this.publisher.publishWithin(manager, {
        name: 'offer.created',
        payload: {
          offerId: saved.id,
          applicationId: toId<ApplicationId>(saved.applicationId),
          createdByUserId: toId<UserId>(createdByUserId),
        },
      });
      return saved;
    });
    return this.compose(offer);
  }

  async send(offerId: string): Promise<OfferRecord> {
    const saved = await this.dataSource.transaction(async (manager) => {
      const offer = await manager.findOne(Offer, {
        where: {
          id: offerId,
          organizationId: this.tenantContext.getOrganizationId(),
        } as FindOptionsWhere<Offer>,
        lock: { mode: 'pessimistic_write' },
      });
      if (!offer) {
        throw new NotFoundError('Offer not found', { id: offerId });
      }
      if (offer.status !== 'draft') {
        throw new ConflictError('Only a draft offer can be sent');
      }
      const sentByUserId = this.tenantContext.getUserId();
      if (!sentByUserId) {
        throw new ValidationFailedError('An offer is sent by a signed-in member of staff');
      }
      offer.status = 'sent';
      offer.sentAt = new Date();
      const persisted = await manager.save(offer);
      // Sending is the moment the pipeline reaches the offer stage; a draft was
      // internal. The stage is never rolled back — decline/withdraw only end the
      // outcome, leaving the reached stage as history.
      await this.moveApplicationStage(manager, persisted.applicationId, 'offer');
      // Pre-hire onboarding opens the candidate's case and portal login from this.
      await this.publisher.publishWithin(manager, {
        name: 'offer.sent',
        payload: {
          offerId: persisted.id,
          applicationId: toId<ApplicationId>(persisted.applicationId),
          sentByUserId,
        },
      });
      return persisted;
    });
    return this.compose(saved);
  }

  async withdraw(offerId: string): Promise<OfferRecord> {
    const saved = await this.dataSource.transaction(async (manager) => {
      const offer = await manager.findOne(Offer, {
        where: {
          id: offerId,
          organizationId: this.tenantContext.getOrganizationId(),
        } as FindOptionsWhere<Offer>,
        lock: { mode: 'pessimistic_write' },
      });
      if (!offer) {
        throw new NotFoundError('Offer not found', { id: offerId });
      }
      if (offer.status !== 'draft' && offer.status !== 'sent') {
        throw new ConflictError('Only a draft or sent offer can be withdrawn');
      }
      offer.status = 'withdrawn';
      offer.respondedAt = new Date();
      const persisted = await manager.save(offer);
      // The company pulled the offer: the application ends rejected.
      await this.closeApplication(manager, persisted.applicationId, 'rejected');
      // Onboarding closes the case and the candidate's portal login.
      await this.publisher.publishWithin(manager, {
        name: 'offer.withdrawn',
        payload: {
          offerId: persisted.id,
          applicationId: toId<ApplicationId>(persisted.applicationId),
          withdrawnByUserId: this.tenantContext.getUserId(),
        },
      });
      return persisted;
    });
    return this.compose(saved);
  }

  async decline(offerId: string, note?: string | null): Promise<OfferRecord> {
    const saved = await this.dataSource.transaction(async (manager) => {
      const offer = await manager.findOne(Offer, {
        where: {
          id: offerId,
          organizationId: this.tenantContext.getOrganizationId(),
        } as FindOptionsWhere<Offer>,
        lock: { mode: 'pessimistic_write' },
      });
      if (!offer) {
        throw new NotFoundError('Offer not found', { id: offerId });
      }
      if (offer.status !== 'sent') {
        throw new ConflictError('Only a sent offer can be declined');
      }
      offer.status = 'declined';
      offer.respondedAt = new Date();
      if (note) offer.notes = note;
      const persisted = await manager.save(offer);
      // The candidate said no: the application ends withdrawn, not rejected.
      await this.closeApplication(manager, persisted.applicationId, 'withdrawn');
      return persisted;
    });
    return this.compose(saved);
  }

  // Stage moves follow the offer facts, so the pipeline is never left claiming
  // an application is interviewing after it has reached the offer. Runs in the
  // caller's transaction: the offer write and the application write commit
  // together, so a retry can never find one without the other.
  private async moveApplicationStage(
    manager: EntityManager,
    applicationId: string,
    stage: 'offer',
  ): Promise<void> {
    const application = await manager.findOne(Application, {
      where: {
        id: applicationId,
        organizationId: this.tenantContext.getOrganizationId(),
      } as FindOptionsWhere<Application>,
    });
    if (application && application.stage !== 'hired' && application.stage !== stage) {
      application.stage = stage;
      await manager.save(application);
    }
  }

  // Terminal sub-stage facts end the application once: only an active, un-hired
  // application is touched, so a later retry or a second decline is a no-op.
  private async closeApplication(
    manager: EntityManager,
    applicationId: string,
    outcome: 'withdrawn' | 'rejected',
  ): Promise<void> {
    const application = await manager.findOne(Application, {
      where: {
        id: applicationId,
        organizationId: this.tenantContext.getOrganizationId(),
      } as FindOptionsWhere<Application>,
    });
    if (application && application.outcome === 'active' && application.stage !== 'hired') {
      application.outcome = outcome;
      await manager.save(application);
    }
  }

  // Acceptance hires: employee in the client's workspace, application hired,
  // posting closed, position filled, request filled — all in one transaction.
  // The offer row is locked and re-checked first, so two concurrent acceptances
  // cannot both pass the status check; a failure anywhere rolls the whole hire
  // back and leaves the offer `sent` for a retry.
  async accept(offerId: string, hiredByUserId: UserId): Promise<AcceptedOffer> {
    await this.platformScope.assertOperator(PERMISSIONS.candidateManage);
    const organizationId = this.tenantContext.getOrganizationId();

    const accepted = await this.dataSource.transaction(async (manager) => {
      const offer = await manager.findOne(Offer, {
        where: { id: offerId, organizationId } as FindOptionsWhere<Offer>,
        lock: { mode: 'pessimistic_write' },
      });
      if (!offer) {
        throw new NotFoundError('Offer not found', { id: offerId });
      }
      if (offer.status !== 'sent') {
        throw new ConflictError('Only a sent offer can be accepted');
      }
      const application = await manager.findOne(Application, {
        where: { id: offer.applicationId, organizationId } as FindOptionsWhere<Application>,
      });
      if (!application) {
        throw new NotFoundError('Application not found', { id: offer.applicationId });
      }
      const [candidate, posting] = await Promise.all([
        manager.findOne(Candidate, {
          where: { id: application.candidateId, organizationId } as FindOptionsWhere<Candidate>,
        }),
        manager.findOne(JobPosting, {
          where: { id: application.jobPostingId, organizationId } as FindOptionsWhere<JobPosting>,
        }),
      ]);
      if (!candidate || !posting) {
        throw new NotFoundError('The offer’s candidate or posting is missing');
      }
      const clientOrganizationId = toId<OrganizationId>(posting.sourceOrganizationId);

      // The employee lands in the client's workspace, inside this transaction.
      const employee = await this.platformScope.switchTo(
        {
          organizationId: clientOrganizationId,
          purpose: 'offer acceptance hires the candidate',
          resourceType: 'offer',
          resourceId: offer.id,
        },
        async () => {
          const hired = await this.hireEmployee(candidate, posting.title, offer, manager);
          // The salary handoff travels as an outbox event in this transaction:
          // compensation's consumer records the first revision idempotently,
          // so recruitment never calls finance synchronously.
          await this.publisher.publishWithin(manager, {
            name: 'offer.accepted',
            payload: {
              offerId: offer.id,
              applicationId: toId<ApplicationId>(application.id),
              employeeId: toId<EmployeeId>(hired.id),
              // The offer is monthly; the salary record is annual.
              annualAmount: Math.round(Number(offer.baseSalary) * 12 * 100) / 100,
              currency: offer.salaryCurrency,
              effectiveDate: offer.startDate,
              acceptedByUserId: hiredByUserId,
            },
          });
          return hired;
        },
        manager,
      );

      offer.status = 'accepted';
      offer.respondedAt = new Date();
      offer.hiredEmployeeId = employee.id;
      await manager.save(offer);

      application.stage = 'hired';
      application.outcome = 'hired';
      await manager.save(application);

      posting.isPublished = false;
      await manager.save(posting);

      // The client-side artefacts: hiring request and position, in the same
      // transaction. `updateHiringRequest` joins this manager (it skips its own
      // position sync when one is supplied).
      await this.platformScope.switchTo(
        {
          organizationId: clientOrganizationId,
          purpose: 'offer acceptance closes the requisition',
          resourceType: 'offer',
          resourceId: offer.id,
        },
        async () => {
          // A posting Tethr HR posted directly has no requisition to close: the
          // hire fills the position matching the posting's title in the
          // workspace they join, created if it does not exist yet.
          if (posting.sourceHiringRequestId === null) {
            const position = await this.positions.ensureByTitle(posting.title, manager);
            await this.positions.setStatus(position.id, 'filled', manager);
            await this.assignments.create(
              {
                employeeId: toId<EmployeeId>(employee.id),
                positionId: toId<PositionId>(position.id),
                validFrom: offer.startDate,
                assignmentType: 'primary',
                isPrimary: true,
                reportsToEmployeeId: null,
              },
              manager,
            );
            return;
          }
          const filled = await this.recruitment.updateHiringRequest({
            hiringRequestId: toId<HiringRequestId>(posting.sourceHiringRequestId),
            status: 'filled',
            tethrNote: `Filled — ${candidate.fullName} accepted the offer.`,
            updatedByUserId: hiredByUserId,
            actor: 'tethr',
            manager,
          });
          // Fill the request's authoritative linked position by id; the title
          // lookup is only the fallback for a request with no established link
          // (titles are neither unique nor immutable, so resolving by title
          // here could fill a different position than the request owns).
          let filledPositionId: string | null = null;
          if (filled.positionId) {
            await this.positions.setStatus(filled.positionId, 'filled', manager);
            filledPositionId = filled.positionId;
          } else {
            const position = await this.positions.ensureByTitle(posting.title, manager);
            // Link before filling: if a competing transaction linked the request
            // elsewhere (or changed its state), the conditional link loses and
            // the title-matched position must not be filled — filling is only
            // ever applied to the request's authoritative link.
            const linked = await this.recruitment.linkPositionForRequest(
              {
                hiringRequestId: filled.id,
                positionId: position.id,
                expectedStatus: 'filled',
              },
              manager,
            );
            if (linked) {
              filled.positionId = position.id;
              await this.positions.setStatus(position.id, 'filled', manager);
              filledPositionId = position.id;
            } else {
              // A competing link won: fill the request's actual position, and
              // touch nothing when there is none (the durable consumer
              // reconciles it).
              const current = await manager.findOne(HiringRequest, {
                where: {
                  id: filled.id,
                  organizationId: this.tenantContext.getOrganizationId(),
                } as FindOptionsWhere<HiringRequest>,
              });
              if (current?.positionId) {
                await this.positions.setStatus(current.positionId, 'filled', manager);
                filledPositionId = current.positionId;
              }
            }
          }

          // The hire's position link, in the same client-org transaction as the
          // employee and the filled position: the new joiner is assigned from
          // day one (startDate), not only once someone edits their manager.
          if (filledPositionId) {
            await this.assignments.create(
              {
                employeeId: toId<EmployeeId>(employee.id),
                positionId: toId<PositionId>(filledPositionId),
                validFrom: offer.startDate,
                assignmentType: 'primary',
                isPrimary: true,
                reportsToEmployeeId: null,
              },
              manager,
            );
          }
        },
        manager,
      );

      return {
        offer,
        application,
        candidate,
        posting,
        employeeId: employee.id,
      };
    });

    return {
      offer: accepted.offer,
      application: accepted.application,
      candidate: accepted.candidate,
      posting: accepted.posting,
      employeeId: accepted.employeeId,
    };
  }

  // Published read for pre-hire onboarding: one offer with its candidate and
  // posting (title, and the employer workspace the hire lands in). Runs in the
  // hiring (Tethr) workspace; the caller establishes that tenant.
  async getOfferRecord(offerId: string): Promise<OfferRecord> {
    const offer = await this.offers.findById(offerId);
    if (!offer) {
      throw new NotFoundError('Offer not found', { id: offerId });
    }
    return this.compose(offer);
  }

  async listOffers(): Promise<OfferRecord[]> {
    const offers = await this.offers.find({ order: { createdAt: 'DESC' } });
    const records: OfferRecord[] = [];
    for (const offer of offers) {
      records.push(await this.compose(offer));
    }
    return records;
  }

  // Employee numbers are unique per workspace; the timestamp suffix can repeat,
  // so a collision (23505) retries with a distinct number rather than failing
  // the hire after the employee write.
  private async hireEmployee(
    candidate: Candidate,
    roleTitle: string,
    offer: Offer,
    manager: EntityManager,
  ): Promise<{ id: string }> {
    const fullName = candidate.fullName.trim();
    const lastSpace = fullName.lastIndexOf(' ');
    const firstName = lastSpace === -1 ? fullName : fullName.slice(0, lastSpace);
    const lastName = lastSpace === -1 ? fullName : fullName.slice(lastSpace + 1);

    for (let attempt = 0; attempt < 5; attempt += 1) {
      const suffix = `${Date.now().toString().slice(-6)}${attempt === 0 ? '' : attempt}`;
      try {
        // Each attempt is a savepoint: a unique violation aborts the ambient
        // Postgres transaction, so the retry needs a rollback target.
        return await manager.transaction((inner) =>
          this.employees.create(
            {
              employeeNumber: `EMP-${suffix}`,
              firstName,
              lastName,
              workEmail: candidate.email,
              roleTitle,
              hireDate: offer.startDate,
              // The offer's probation length becomes a concrete end date on the
              // employee record.
              probationEndDate:
                offer.probationDays !== null && offer.probationDays >= 0
                  ? addIsoDays(offer.startDate, offer.probationDays)
                  : undefined,
              noticePeriodDays: offer.noticePeriodDays,
              workerType: offer.employmentBasis === 'intern' ? 'intern' : 'permanent',
            },
            inner,
          ),
        );
      } catch (error) {
        if ((error as { code?: string }).code !== '23505' || attempt === 4) {
          throw error;
        }
      }
    }
    throw new ConflictError('Could not allocate a unique employee number');
  }

  private async compose(offer: Offer): Promise<OfferRecord> {
    const application = await this.applications.findById(offer.applicationId);
    if (!application) {
      throw new NotFoundError('Application not found', { id: offer.applicationId });
    }
    const [candidate, posting] = await Promise.all([
      this.candidates.findById(application.candidateId),
      this.postings.findById(application.jobPostingId),
    ]);
    return { offer, application, candidate, posting };
  }
}
