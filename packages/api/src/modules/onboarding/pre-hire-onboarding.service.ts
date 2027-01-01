import { randomBytes } from 'node:crypto';

import {
  otherOfferCurrency,
  toId,
  type EmployeeId,
  type FormId,
  type FormSubmissionId,
  type OnboardingAutomationStep,
  type OnboardingCaseId,
  type OrganizationId,
  type UserId,
} from '@hrms/shared';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, In, IsNull, Not, type FindOptionsWhere } from 'typeorm';

import { ConflictError, NotFoundError, ValidationFailedError } from '../../common/errors';
import { AuditService } from '../../core/audit/audit.service';
import { AccountInviteTokenService } from '../../core/auth/account-invite-token.service';
import { AuthService } from '../../core/auth/auth.service';
import type { User } from '../../core/auth/user.entity';
import { AuthorizationService } from '../../core/authz/authz.service';
import { PERMISSIONS } from '../../core/authz/permissions';
import { DomainEventPublisher } from '../../core/events/domain-event-publisher.service';
import { NotificationService } from '../../core/notifications/notification.service';
import { PlatformScopeService } from '../../core/tenancy/platform-scope.service';
import { TenantContextService } from '../../core/tenancy/tenant-context.service';
import { TenantScopedRepository } from '../../core/tenancy/tenant-scoped.repository';
import { EmployeeDirectoryService, EmployeeService } from '../employee';
import { FormsService } from '../forms/forms.service';
import { OrganizationService } from '../organization/organization.service';
import { OfferService } from '../recruitment/offer.service';

import {
  formatEmployeeNumber,
  isPlaceholderEmployeeNumber,
  nextSequence,
  seriesPrefix,
} from './employee-number';
import { OnboardingAutomationRun } from './entities/onboarding-automation-run.entity';
import { OnboardingCase } from './entities/onboarding-case.entity';
import { OnboardingAutomationService } from './onboarding-automation.service';
import { ONBOARDING_CASE_REPOSITORY } from './onboarding.tokens';
import { PreHireInviteService, type InviteLink } from './pre-hire-invite.service';

export type DocumentKind = 'offerLetter' | 'contract' | 'nda' | 'salaryLetter' | 'documentsFolder';

export type HrOnboardingView = {
  readonly onboarding: OnboardingCase;
  readonly offerStatus: 'draft' | 'sent' | 'accepted' | 'declined' | 'withdrawn';
  // When the offer went out, or null if it never did (still a draft, or
  // withdrawn as one). The status alone cannot tell a withdrawn draft apart.
  readonly offerSentAt: Date | null;
  readonly employeeNumber: string | null;
  readonly runs: readonly OnboardingAutomationRun[];
  readonly invite: InviteLink | null;
  readonly automationReady: boolean;
  // Whether "Email portal invite" really sends (email is configured).
  readonly inviteEmailAvailable: boolean;
};

export type InviteDescription = {
  readonly candidateName: string;
  readonly employerName: string;
  readonly email: string;
  readonly alreadySetUp: boolean;
};

// A hire whose contract is made but not yet sent: HR's to-do list.
export type ContractToSend = {
  readonly offerId: string;
  readonly candidateId: string;
  readonly candidateName: string;
  readonly personalEmail: string;
  readonly jobTitle: string;
  readonly employerName: string;
  readonly contractUrl: string | null;
};

// Two names match when they are the same words, ignoring case and spacing —
// the typed name is a signature, not a password.
const normalizeName = (value: string): string => value.trim().replace(/\s+/g, ' ').toLowerCase();

// A login placeholder nobody knows: the owner chooses the real password
// through the invite link.
const placeholderPassword = (): string => randomBytes(24).toString('base64url');

// Pre-hire onboarding: an offer draft is prepared with the candidate's portal
// link in it → HR reviews and sends it → the candidate opens the link, sets a
// password and accepts (the hire is settled on the offer's issuer's behalf) →
// fills the onboarding form → signs the contract → HR activates them into a
// full employee login. The case lives in
// the employer's workspace; HR reaches it from Tethr through platform scope.
@Injectable()
export class PreHireOnboardingService {
  private readonly logger = new Logger(PreHireOnboardingService.name);

  constructor(
    @Inject(ONBOARDING_CASE_REPOSITORY)
    private readonly cases: TenantScopedRepository<OnboardingCase>,
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly publisher: DomainEventPublisher,
    private readonly audit: AuditService,
    private readonly tenantContext: TenantContextService,
    private readonly platformScope: PlatformScopeService,
    private readonly auth: AuthService,
    private readonly authorization: AuthorizationService,
    private readonly inviteTokens: AccountInviteTokenService,
    private readonly offers: OfferService,
    private readonly organizations: OrganizationService,
    private readonly forms: FormsService,
    private readonly employees: EmployeeService,
    private readonly directory: EmployeeDirectoryService,
    private readonly invites: PreHireInviteService,
    private readonly automation: OnboardingAutomationService,
    private readonly notifications: NotificationService,
  ) {}

  // ======== Opening a case (offer.created consumer; hiring workspace, as creator) ========

  async openFromOffer(offerId: string, sentByUserId: UserId): Promise<OnboardingCase | null> {
    const record = await this.offers.getOfferRecord(offerId);
    const { candidate, posting, offer } = record;
    if (!candidate || !posting) {
      this.logger.warn(`Offer ${offerId} has no candidate or posting; no onboarding opened`);
      return null;
    }
    const hiringOrganizationId = this.tenantContext.getOrganizationId();
    const employerId = toId<OrganizationId>(posting.sourceOrganizationId);
    const employer = await this.organizations.getById(employerId);
    const employerName = employer?.displayName ?? employer?.legalName ?? 'Your employer';

    return this.platformScope.switchTo(
      {
        organizationId: employerId,
        purpose: 'offer sent opens pre-hire onboarding',
        resourceType: 'offer',
        resourceId: offerId,
      },
      async () => {
        const existing = await this.findByOffer(offerId);
        if (existing) return existing;

        const created = await this.cases.save(
          this.cases.create({
            offerId,
            applicationId: offer.applicationId,
            hiringOrganizationId,
            issuedByUserId: sentByUserId,
            userId: null,
            employeeId: null,
            candidateName: candidate.fullName.trim(),
            personalEmail: candidate.email.toLowerCase(),
            jobTitle: posting.title,
            employerName,
            monthlySalary: offer.baseSalary,
            salaryCurrency: offer.salaryCurrency,
            startDate: offer.startDate,
            probationDays: offer.probationDays,
            noticePeriodDays: offer.noticePeriodDays,
            ...monthlySalaries(
              offer.baseSalary,
              offer.salaryCurrency,
              offer.equivalentMonthlySalary,
            ),
            employmentBasis: offer.employmentBasis,
            partTimeStartDate: offer.partTimeStartDate,
            partTimeEndDate: offer.partTimeEndDate,
            status: 'offerDraft',
            inviteNonce: this.invites.newNonce(),
            inviteExpiresAt: this.invites.newExpiry(),
          }),
        );
        // The offer email carries the portal link, so the restricted login
        // exists from the draft on. Nobody can use it without that link, and
        // withdrawing the offer switches it off again.
        const login = await this.preparePortalLogin(created);
        await this.audit.record({
          action: 'open',
          resourceType: 'onboarding_case',
          resourceId: login.id,
          after: { offerId, status: 'offerDraft', userId: login.userId },
        });
        // With the workflow connected it makes the offer letter and saves the
        // email as a Gmail draft for HR to review and send. If something the
        // workflow needs is missing, the step is recorded as blocked with the
        // reason instead of being sent to stop half-way. That includes a case
        // with no portal login: its draft would carry no portal link.
        if (await this.automation.isReadyFor(hiringOrganizationId)) {
          const blocker = login.userId
            ? await this.automation.workflowBlocker(login, 'offer')
            : await this.noPortalLoginReason(login);
          if (blocker) {
            await this.automation.recordBlockedRun(login, 'offer', sentByUserId, blocker);
          } else {
            await this.automation.requestRun(login, 'offer', sentByUserId);
          }
        }
        return login;
      },
    );
  }

  // Called by the offer.sent outbox consumer once HR confirms the Gmail draft
  // was sent (or the candidate opened its portal link first). The login was
  // made with the draft; cases opened before that get it here.
  async markOfferSent(offerId: string): Promise<OnboardingCase> {
    this.requireUserId();
    return this.inEmployer(
      offerId,
      'prepare candidate access after offer sent',
      async (onboarding) => {
        if (onboarding.status !== 'offerDraft') return onboarding;

        const prepared = onboarding.userId ? onboarding : await this.preparePortalLogin(onboarding);
        prepared.status = 'invited';
        const saved = await this.cases.save(prepared);
        await this.audit.record({
          action: 'inviteReady',
          resourceType: 'onboarding_case',
          resourceId: saved.id,
          after: { offerId, userId: saved.userId },
        });
        return saved;
      },
    );
  }

  // ======== HR (Tethr workspace, candidate:manage) ========

  async viewForOffer(offerId: string): Promise<HrOnboardingView | null> {
    const employerId = await this.employerOfOffer(offerId);
    const { offer } = await this.offers.getOfferRecord(offerId);
    // A read after the operator guard: scoped to the employer, not audited per
    // poll (writes below go through the audited platform switch).
    return this.tenantContext.run(
      { organizationId: employerId, userId: this.tenantContext.getUserId() },
      async () => {
        const onboarding = await this.findByOffer(offerId);
        if (!onboarding) return null;
        const employee = onboarding.employeeId
          ? await this.directory.getById(toId<EmployeeId>(onboarding.employeeId))
          : null;
        return {
          onboarding,
          offerStatus: offer.status,
          offerSentAt: offer.sentAt,
          employeeNumber: employee?.employeeNumber ?? null,
          runs: await this.automation.listRuns(onboarding.id),
          // The link the offer email carries, for HR to copy if the
          // candidate lost it (or when HR writes the offer email by hand).
          invite:
            (onboarding.status === 'offerDraft' || onboarding.status === 'invited') &&
            onboarding.userId !== null &&
            !onboarding.firstSignedInAt
              ? this.invites.linkFor(onboarding)
              : null,
          automationReady: await this.automation.isReadyFor(onboarding.hiringOrganizationId),
          inviteEmailAvailable: this.notifications.emailDelivers,
        };
      },
    );
  }

  async runStep(offerId: string, step: OnboardingAutomationStep): Promise<OnboardingAutomationRun> {
    const userId = this.requireUserId();
    return this.inEmployer(offerId, 'run an onboarding step', async (onboarding) => {
      await this.assertStepReady(onboarding, step);
      return this.automation.requestRun(onboarding, step, userId);
    });
  }

  async setDocument(
    offerId: string,
    kind: DocumentKind,
    url: string | null,
  ): Promise<OnboardingCase> {
    return this.inEmployer(offerId, 'attach an onboarding document', async (onboarding) => {
      const value = url?.trim() || null;
      if (kind === 'offerLetter') onboarding.offerLetterUrl = value;
      if (kind === 'contract' && value !== onboarding.contractUrl) {
        if (onboarding.contractSignedAt) {
          throw new ValidationFailedError('They have already signed the contract.');
        }
        // A different contract has to be reviewed and sent again.
        onboarding.contractUrl = value;
        onboarding.contractSentAt = null;
      }
      if (kind === 'nda') onboarding.ndaUrl = value;
      if (kind === 'salaryLetter') onboarding.salaryLetterUrl = value;
      if (kind === 'documentsFolder') onboarding.documentsFolderUrl = value;
      const saved = await this.cases.save(onboarding);
      await this.audit.record({
        action: 'setDocument',
        resourceType: 'onboarding_case',
        resourceId: saved.id,
        after: { kind, set: value !== null },
      });
      return saved;
    });
  }

  // The monthly salary the letters print, in the offer's currency (the
  // employer's: PKR for Tethr, USD for clients). HR corrects it here before
  // running a step. The other currency's figure is cleared, so a stale one
  // never reaches the letters: the workflow works it out.
  async setMonthlySalary(offerId: string, monthlySalary: number): Promise<OnboardingCase> {
    return this.inEmployer(offerId, 'set the salary of a hire', async (onboarding) => {
      if (!(monthlySalary > 0)) {
        throw new ValidationFailedError('The monthly salary must be more than zero.');
      }
      const before = {
        monthly: onboarding.monthlySalary,
        usd: onboarding.monthlySalaryUsd,
        pkr: onboarding.monthlySalaryPkr,
      };
      const amount = monthlySalary.toFixed(2);
      onboarding.monthlySalary = amount;
      Object.assign(onboarding, monthlySalaries(amount, onboarding.salaryCurrency, null));
      const saved = await this.cases.save(onboarding);
      await this.audit.record({
        action: 'setSalaries',
        resourceType: 'onboarding_case',
        resourceId: saved.id,
        before,
        after: {
          monthly: saved.monthlySalary,
          usd: saved.monthlySalaryUsd,
          pkr: saved.monthlySalaryPkr,
        },
      });
      return saved;
    });
  }

  // Both monthly salaries at once, as older pages send them.
  async setSalaries(
    offerId: string,
    monthlySalaryUsd: number,
    monthlySalaryPkr: number,
  ): Promise<OnboardingCase> {
    return this.inEmployer(offerId, 'set the salaries of a hire', async (onboarding) => {
      if (!(monthlySalaryUsd > 0) || !(monthlySalaryPkr > 0)) {
        throw new ValidationFailedError('Both monthly salaries must be more than zero.');
      }
      const before = { usd: onboarding.monthlySalaryUsd, pkr: onboarding.monthlySalaryPkr };
      onboarding.monthlySalaryUsd = monthlySalaryUsd.toFixed(2);
      onboarding.monthlySalaryPkr = monthlySalaryPkr.toFixed(2);
      // The offer's own figure follows, so the portal shows what the letters say.
      const currency = onboarding.salaryCurrency.toUpperCase();
      if (currency === 'USD') onboarding.monthlySalary = onboarding.monthlySalaryUsd;
      if (currency === 'PKR') onboarding.monthlySalary = onboarding.monthlySalaryPkr;
      const saved = await this.cases.save(onboarding);
      await this.audit.record({
        action: 'setSalaries',
        resourceType: 'onboarding_case',
        resourceId: saved.id,
        before,
        after: { usd: saved.monthlySalaryUsd, pkr: saved.monthlySalaryPkr },
      });
      return saved;
    });
  }

  // HR has reviewed the contract and emailed it to the hire. Only now does the
  // contract appear in their portal for signing.
  async markContractSent(offerId: string): Promise<OnboardingCase> {
    return this.inEmployer(offerId, 'mark a contract as sent', async (onboarding) => {
      if (onboarding.status !== 'accepted') {
        throw new ValidationFailedError('Only an accepted offer has a contract to send.');
      }
      if (!onboarding.contractUrl) {
        throw new ValidationFailedError('The contract is not made yet.');
      }
      if (onboarding.contractSignedAt) {
        throw new ValidationFailedError('They have already signed the contract.');
      }
      if (onboarding.contractSentAt) return onboarding;
      onboarding.contractSentAt = new Date();
      const saved = await this.cases.save(onboarding);
      await this.audit.record({
        action: 'markContractSent',
        resourceType: 'onboarding_case',
        resourceId: saved.id,
      });
      return saved;
    });
  }

  // Every accepted hire whose contract is made but not sent, across the
  // employers Tethr hires for. A read after the operator guard, like
  // viewForOffer: each employer's cases are read in that workspace.
  async contractsToSend(): Promise<ContractToSend[]> {
    await this.platformScope.assertOperator(PERMISSIONS.candidateManage);
    const accepted = (await this.offers.listOffers()).filter(
      (record) => record.offer.status === 'accepted' && record.posting && record.candidate,
    );
    const byEmployer = new Map<string, typeof accepted>();
    for (const record of accepted) {
      const employerId = record.posting?.sourceOrganizationId as string;
      byEmployer.set(employerId, [...(byEmployer.get(employerId) ?? []), record]);
    }
    const userId = this.tenantContext.getUserId();
    const result: ContractToSend[] = [];
    for (const [employerId, records] of byEmployer) {
      const cases = await this.tenantContext.run(
        { organizationId: toId<OrganizationId>(employerId), userId },
        () =>
          this.cases.find({
            where: {
              offerId: In(records.map((record) => record.offer.id)),
              status: 'accepted',
              contractUrl: Not(IsNull()),
              contractSentAt: IsNull(),
              contractSignedAt: IsNull(),
            } as FindOptionsWhere<OnboardingCase>,
          }),
      );
      for (const onboarding of cases) {
        const record = records.find((item) => item.offer.id === onboarding.offerId);
        if (!record) continue;
        result.push({
          offerId: onboarding.offerId,
          candidateId: record.application.candidateId,
          candidateName: onboarding.candidateName,
          personalEmail: onboarding.personalEmail,
          jobTitle: onboarding.jobTitle,
          employerName: onboarding.employerName,
          contractUrl: onboarding.contractUrl,
        });
      }
    }
    return result.sort((left, right) => left.candidateName.localeCompare(right.candidateName));
  }

  // Emails the candidate their portal link again from the HRMS, for when the
  // offer email went astray. The offer email itself already carries it.
  async emailPortalInvite(
    offerId: string,
  ): Promise<{ readonly sentTo: string; readonly expiresAt: Date }> {
    if (!this.notifications.emailDelivers) {
      throw new ValidationFailedError(
        'Email is not set up on the server yet. Copy the invite link and send it to them yourself.',
      );
    }
    return this.inEmployer(offerId, 'email a pre-hire portal invite', async (onboarding) => {
      if (onboarding.status !== 'invited') {
        throw new ValidationFailedError('They have already answered the offer.');
      }
      if (onboarding.firstSignedInAt) {
        throw new ValidationFailedError('They have already set up their login.');
      }
      const invite = this.invites.linkFor(onboarding);
      if (!invite) {
        throw new ValidationFailedError(
          'The offer has expired. Extend it first, then send the invite.',
        );
      }
      await this.notifications.send({
        channel: 'email',
        to: onboarding.personalEmail,
        templateKey: 'preHireInvite',
        data: {
          candidateName: splitFirstName(onboarding.candidateName),
          employerName: onboarding.employerName,
          jobTitle: onboarding.jobTitle,
          inviteUrl: invite.url,
          validUntil: new Intl.DateTimeFormat('en-GB', {
            dateStyle: 'long',
            timeZone: 'Asia/Karachi',
          }).format(invite.expiresAt),
        },
      });
      await this.audit.record({
        action: 'emailInvite',
        resourceType: 'onboarding_case',
        resourceId: onboarding.id,
        after: { expiresAt: invite.expiresAt.toISOString() },
      });
      return { sentTo: onboarding.personalEmail, expiresAt: invite.expiresAt };
    });
  }

  // Extend an unanswered offer by another validity window (it also revives one
  // that ran out). While the candidate has not set up their login, the invite
  // link is replaced too (the old one stops working) and returned.
  async extendOffer(
    offerId: string,
  ): Promise<{ readonly invite: InviteLink | null; readonly validUntil: Date }> {
    return this.inEmployer(offerId, 'extend a pre-hire offer', async (onboarding) => {
      if (onboarding.status !== 'invited') {
        throw new ValidationFailedError(
          'Only an offer that is still waiting for an answer can be extended.',
        );
      }
      if (!onboarding.firstSignedInAt) onboarding.inviteNonce = this.invites.newNonce();
      onboarding.inviteExpiresAt = this.invites.newExpiry();
      const saved = await this.cases.save(onboarding);
      await this.audit.record({
        action: 'extendOffer',
        resourceType: 'onboarding_case',
        resourceId: saved.id,
        after: { validUntil: saved.inviteExpiresAt.toISOString() },
      });
      return {
        invite: saved.firstSignedInAt ? null : this.invites.linkFor(saved),
        validUntil: saved.inviteExpiresAt,
      };
    });
  }

  // Everything done → the login becomes a full employee login.
  async activate(offerId: string): Promise<OnboardingCase> {
    return this.inEmployer(offerId, 'activate a hire', async (onboarding) => {
      const missing: string[] = [];
      if (onboarding.status !== 'accepted') missing.push('the accepted offer');
      if (!onboarding.employeeId) missing.push('the employee record');
      if (!onboarding.formSubmittedAt) missing.push('the onboarding form');
      if (!onboarding.contractSignedAt) missing.push('the signed contract');
      if (!onboarding.userId) missing.push('a login');
      if (missing.length > 0) {
        throw new ValidationFailedError(
          `Not ready to activate yet — still waiting for ${missing.join(', ')}.`,
        );
      }
      const userId = toId<UserId>(onboarding.userId as string);
      await this.authorization.replaceSystemRole(userId, 'employee');
      onboarding.status = 'active';
      onboarding.activatedAt = new Date();
      const saved = await this.cases.save(onboarding);
      await this.audit.record({
        action: 'activate',
        resourceType: 'onboarding_case',
        resourceId: saved.id,
      });
      return saved;
    });
  }

  // HR switches the portal off (no-show, withdrawn offer, any reason).
  async deactivate(offerId: string, reason: string | null): Promise<OnboardingCase> {
    return this.inEmployer(offerId, 'deactivate a pre-hire', async (onboarding) => {
      if (onboarding.status === 'active') {
        throw new ValidationFailedError(
          'This person is already an active employee; manage their login in Members.',
        );
      }
      return this.close(onboarding, 'deactivated', reason?.trim() || 'Switched off by HR');
    });
  }

  // ======== The candidate (employer workspace, onboarding:self) ========

  async mine(): Promise<OnboardingCase> {
    const userId = this.requireUserId();
    const onboarding = await this.cases.findOne({
      where: { userId } as FindOptionsWhere<OnboardingCase>,
      order: { createdAt: 'DESC' },
    });
    if (!onboarding) throw new NotFoundError('No onboarding found for this login');
    return onboarding;
  }

  async respond(accept: boolean, typedName: string): Promise<OnboardingCase> {
    const onboarding = await this.confirmOfferReceived(await this.mine());
    if (onboarding.status !== 'invited') {
      throw new ValidationFailedError('You have already answered this offer.');
    }
    if (onboarding.inviteExpiresAt.getTime() <= Date.now()) {
      throw new ValidationFailedError(
        'This offer has expired. Contact Tethr HR if you would still like to accept it.',
      );
    }
    if (normalizeName(typedName) !== normalizeName(onboarding.candidateName)) {
      throw new ValidationFailedError(
        `Type your full name exactly as shown: ${onboarding.candidateName}.`,
      );
    }
    const saved = await this.dataSource.transaction(async (manager) => {
      onboarding.status = accept ? 'accepted' : 'declined';
      onboarding.respondedAt = new Date();
      onboarding.responseName = typedName.trim();
      const persisted = await manager.save(onboarding);
      await this.publisher.publishWithin(manager, {
        name: 'onboarding.offerResponded',
        payload: {
          onboardingCaseId: toId<OnboardingCaseId>(persisted.id),
          offerId: persisted.offerId,
          hiringOrganizationId: persisted.hiringOrganizationId,
          issuedByUserId: persisted.issuedByUserId,
          response: accept ? 'accepted' : 'declined',
        },
      });
      return persisted;
    });
    await this.audit.record({
      action: accept ? 'acceptOffer' : 'declineOffer',
      resourceType: 'onboarding_case',
      resourceId: saved.id,
    });
    if (!accept && saved.userId) {
      // A declined offer closes the portal for good.
      await this.auth.disableUser(toId<UserId>(saved.userId));
    }
    return saved;
  }

  // The onboarding form, reused until its link expires. Only after the offer is
  // accepted and the employee record exists (the form fills that record).
  async formLink(): Promise<{ readonly slug: string; readonly submitted: boolean } | null> {
    const onboarding = await this.mine();
    if (onboarding.status !== 'accepted' || !onboarding.employeeId) return null;
    if (onboarding.formSubmittedAt) {
      return { slug: onboarding.formLinkSlug ?? '', submitted: true };
    }
    if (
      onboarding.formLinkSlug &&
      onboarding.formLinkExpiresAt &&
      onboarding.formLinkExpiresAt.getTime() > Date.now()
    ) {
      return { slug: onboarding.formLinkSlug, submitted: false };
    }
    const intake = await this.forms.ensureEmployeeIntakeForm();
    const link = await this.forms.mintLink(toId<FormId>(intake.form.id), onboarding.employeeId);
    onboarding.formLinkSlug = link.slug;
    onboarding.formLinkExpiresAt = link.expiresAt;
    await this.cases.save(onboarding);
    return { slug: link.slug, submitted: false };
  }

  async signContract(typedName: string): Promise<OnboardingCase> {
    const onboarding = await this.mine();
    if (onboarding.status !== 'accepted') {
      throw new ValidationFailedError('Accept your offer first.');
    }
    if (!onboarding.formSubmittedAt) {
      throw new ValidationFailedError('Fill in the onboarding form first.');
    }
    if (!onboarding.contractUrl || !onboarding.contractSentAt) {
      throw new ValidationFailedError('Your contract is not ready yet.');
    }
    if (onboarding.contractSignedAt) return onboarding;
    if (normalizeName(typedName) !== normalizeName(onboarding.candidateName)) {
      throw new ValidationFailedError(
        `Type your full name exactly as shown: ${onboarding.candidateName}.`,
      );
    }
    onboarding.contractSignedAt = new Date();
    onboarding.contractSignedName = typedName.trim();
    const saved = await this.cases.save(onboarding);
    await this.audit.record({
      action: 'signContract',
      resourceType: 'onboarding_case',
      resourceId: saved.id,
    });
    return saved;
  }

  // ======== Invite links (public; the link is the credential) ========

  async describeInvite(token: string): Promise<InviteDescription> {
    const { onboarding, user } = await this.resolveInvite(token);
    return {
      candidateName: onboarding.candidateName,
      employerName: onboarding.employerName,
      email: user.email,
      alreadySetUp: onboarding.firstSignedInAt !== null,
    };
  }

  async acceptInvite(
    token: string,
    password: string,
  ): Promise<{ readonly user: User; readonly token: string }> {
    const invite = this.inviteTokens.verify(token);
    return this.tenantContext.run(
      { organizationId: invite.organizationId, userId: invite.userId },
      async () => {
        const resolved = await this.resolveInvite(token);
        if (resolved.onboarding.firstSignedInAt) {
          throw new ValidationFailedError(
            'Your login is already set up. Sign in with your email and password.',
          );
        }
        const onboarding = await this.confirmOfferReceived(resolved.onboarding);
        const user = await this.auth.setInitialPassword(invite.userId, password);
        onboarding.firstSignedInAt = new Date();
        await this.cases.save(onboarding);
        await this.audit.record({
          action: 'acceptInvite',
          resourceType: 'onboarding_case',
          resourceId: onboarding.id,
        });
        return { user, token: this.auth.issueToken(user) };
      },
    );
  }

  // ======== Consumers (employer workspace unless noted) ========

  // onboarding.offerResponded → settle the offer in the hiring workspace, on
  // the behalf of the person who sent it (they authorised the hire by sending
  // it). An offer HR already settled by hand is left alone; any other refusal
  // (say, the hiring request is not open) is recorded on the case for HR
  // instead of being retried forever.
  async settleOffer(input: {
    readonly onboardingCaseId: string;
    readonly offerId: string;
    readonly hiringOrganizationId: OrganizationId;
    readonly issuedByUserId: UserId;
    readonly response: 'accepted' | 'declined';
  }): Promise<void> {
    const issue = await this.tenantContext.run(
      { organizationId: input.hiringOrganizationId, userId: input.issuedByUserId },
      async (): Promise<string | null> => {
        try {
          if (input.response === 'accepted') {
            await this.offers.accept(input.offerId, input.issuedByUserId);
          } else {
            await this.offers.decline(input.offerId, 'Declined in the pre-hire portal');
          }
          return null;
        } catch (error) {
          const record = await this.offers.getOfferRecord(input.offerId).catch(() => null);
          if (record && record.offer.status !== 'sent') {
            this.logger.log(`Offer ${input.offerId} was already settled; nothing to do`);
            return null;
          }
          const message = error instanceof Error ? error.message : 'Unknown error';
          this.logger.warn(`Could not settle offer ${input.offerId} automatically: ${message}`);
          return message;
        }
      },
    );
    const onboarding = await this.cases.findById(input.onboardingCaseId);
    if (onboarding && onboarding.hireIssue !== issue) {
      onboarding.hireIssue = issue;
      await this.cases.save(onboarding);
    }
  }

  // offer.withdrawn (hiring workspace, as the person who withdrew it) → close
  // the case and switch the portal login off. The login exists from the offer
  // draft on, because the draft carries the portal link.
  async closeForWithdrawnOffer(offerId: string): Promise<void> {
    const record = await this.offers.getOfferRecord(offerId);
    if (!record.posting) return;
    await this.platformScope.switchTo(
      {
        organizationId: toId<OrganizationId>(record.posting.sourceOrganizationId),
        purpose: 'withdrawn offer closes pre-hire onboarding',
        resourceType: 'offer',
        resourceId: offerId,
      },
      async () => {
        const onboarding = await this.findByOffer(offerId);
        if (!onboarding) return;
        if (onboarding.status !== 'offerDraft' && onboarding.status !== 'invited') return;
        await this.close(onboarding, 'deactivated', 'The offer was withdrawn');
      },
    );
  }

  // candidate.deleted (hiring workspace, as the person who deleted them) → the
  // candidate is gone: remove each offer's case with its automation runs, the
  // onboarding form they sent and their portal login. Each case lives in its
  // employer's workspace, which the event names, so recruitment's tables are
  // never read. Idempotent: a case already gone is skipped. A hire who was a
  // real employee was kept (made inactive): their case, signed contract and
  // login are part of their employee record, so the case is only closed.
  async removeForDeletedCandidate(
    offers: readonly {
      readonly offerId: string;
      readonly employerOrganizationId: OrganizationId;
      readonly hiredEmployeeId: EmployeeId | null;
      readonly employeeKept?: boolean;
    }[],
  ): Promise<void> {
    for (const offer of offers) {
      if (offer.employeeKept === true) {
        await this.closeForKeptEmployee(offer);
        continue;
      }
      await this.platformScope.switchTo(
        {
          organizationId: offer.employerOrganizationId,
          purpose: 'deleted candidate removes pre-hire onboarding',
          resourceType: 'offer',
          resourceId: offer.offerId,
        },
        async () => {
          const organizationId = this.tenantContext.getOrganizationId();
          const removed = await this.dataSource.transaction(async (manager) => {
            const onboarding = await manager.findOne(OnboardingCase, {
              where: { offerId: offer.offerId, organizationId } as FindOptionsWhere<OnboardingCase>,
            });
            if (!onboarding) return null;
            await manager.delete(OnboardingAutomationRun, { caseId: onboarding.id, organizationId });
            const storageKeys = onboarding.formSubmissionId
              ? await this.forms.deleteSubmissions([onboarding.formSubmissionId], manager)
              : [];
            await manager.delete(OnboardingCase, { id: onboarding.id, organizationId });
            await this.audit.record(
              {
                action: 'removeForDeletedCandidate',
                resourceType: 'onboarding_case',
                resourceId: onboarding.id,
                before: { offerId: onboarding.offerId, status: onboarding.status },
              },
              manager,
            );
            return { userId: onboarding.userId, storageKeys };
          });
          if (!removed) return;
          if (removed.userId) await this.removePortalLogin(removed.userId, offer.hiredEmployeeId);
          await this.forms.deleteStoredFiles(removed.storageKeys);
        },
      );
    }
  }

  private async closeForKeptEmployee(offer: {
    readonly offerId: string;
    readonly employerOrganizationId: OrganizationId;
  }): Promise<void> {
    await this.platformScope.switchTo(
      {
        organizationId: offer.employerOrganizationId,
        purpose: 'deleted candidate closes the onboarding of a kept employee',
        resourceType: 'offer',
        resourceId: offer.offerId,
      },
      async () => {
        const onboarding = await this.findByOffer(offer.offerId);
        if (!onboarding || onboarding.status === 'deactivated') return;
        await this.close(
          onboarding,
          'deactivated',
          'Their candidate record was deleted and they are no longer an employee.',
        );
      },
    );
  }

  // offer.accepted → the hire exists: link the case and the login to it. Also
  // covers HR accepting on the candidate's behalf from the hiring board.
  async linkHiredEmployee(offerId: string, employeeId: EmployeeId): Promise<void> {
    const onboarding = await this.findByOffer(offerId);
    if (!onboarding) return;
    onboarding.employeeId = employeeId;
    onboarding.hireIssue = null;
    if (onboarding.status === 'invited') {
      onboarding.status = 'accepted';
      onboarding.respondedAt = onboarding.respondedAt ?? new Date();
    }
    await this.cases.save(onboarding);
    if (onboarding.userId) {
      await this.auth.updateUserEmployeeLink(toId<UserId>(onboarding.userId), employeeId);
    }
    // The hire now has an employee record with a placeholder number: give it
    // its real one. Not being able to is not a failure of the hire: the
    // contract step tries again, and says what is missing.
    try {
      await this.ensureEmployeeNumber(onboarding);
    } catch (error) {
      this.logger.warn(
        `No employee ID made for onboarding ${onboarding.id}: ${error instanceof Error ? error.message : 'unknown'}`,
      );
    }
  }

  // form.submitted (employee intake) → tick the form step for the hire it
  // belongs to (the link's refId is their employee id).
  async recordFormSubmission(submissionId: FormSubmissionId): Promise<void> {
    const { submission } = await this.forms.getSubmissionForProjection(submissionId);
    const refId = submission.metadata?.['refId'];
    if (typeof refId !== 'string') return;
    const onboarding = await this.cases.findOne({
      where: { employeeId: refId } as FindOptionsWhere<OnboardingCase>,
    });
    if (!onboarding || onboarding.formSubmittedAt) return;
    onboarding.formSubmittedAt = submission.submittedAt;
    onboarding.formSubmissionId = submission.id;
    const saved = await this.cases.save(onboarding);
    await this.startContract(saved);
  }

  // The details are in, so the contract and salary letter are made
  // straight away. They go to HR (Slack and the hiring board) for review, not
  // to the candidate. Anything that stops the step is recorded on the case as
  // a failed run with the reason, for HR to fix and start again by hand.
  private async startContract(onboarding: OnboardingCase): Promise<void> {
    if (onboarding.status !== 'accepted' || !onboarding.employeeId || onboarding.contractUrl)
      return;
    if (!(await this.automation.isReadyFor(onboarding.hiringOrganizationId))) return;
    try {
      await this.ensureEmployeeNumber(onboarding);
      const blocker = await this.automation.workflowBlocker(onboarding, 'contract');
      if (blocker) {
        await this.automation.recordBlockedRun(onboarding, 'contract', null, blocker);
        return;
      }
      await this.automation.requestRun(onboarding, 'contract', null);
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Unknown error';
      this.logger.warn(`Contract not started for onboarding ${onboarding.id}: ${message}`);
      // Already running: nothing to tell HR.
      if (error instanceof ConflictError) return;
      await this.automation
        .recordBlockedRun(onboarding, 'contract', null, message)
        .catch(() => undefined);
    }
  }

  // ======== Internals ========

  // What each step needs before the workflow can do its job.
  private async assertStepReady(
    onboarding: OnboardingCase,
    step: OnboardingAutomationStep,
  ): Promise<void> {
    if (step === 'offer') {
      // A draft can be made again (say, after a failed run), and so can the
      // letter of an offer that is out but not answered yet.
      if (onboarding.status !== 'offerDraft' && onboarding.status !== 'invited') {
        throw new ValidationFailedError('The offer has already been answered.');
      }
      if (onboarding.inviteExpiresAt.getTime() <= Date.now()) {
        throw new ValidationFailedError(
          'The offer has expired. Extend it first, then send it again.',
        );
      }
      // The letter carries the portal link. A case opened while its email was
      // taken gets its login now if the email has been freed since.
      if (!onboarding.userId) {
        const prepared = await this.preparePortalLogin(onboarding);
        if (!prepared.userId) {
          throw new ValidationFailedError(await this.noPortalLoginReason(onboarding));
        }
      }
      return;
    }
    if (onboarding.status !== 'accepted' || !onboarding.employeeId) {
      throw new ValidationFailedError('This step runs after they accept the offer.');
    }
    if (!onboarding.formSubmittedAt) {
      throw new ValidationFailedError(
        'This step needs their onboarding form (CNIC, address, bank details).',
      );
    }
    if (step === 'contract') {
      if (onboarding.contractSignedAt) {
        throw new ValidationFailedError('They have already signed the contract.');
      }
      // The contract prints the Employee ID, so it is made now if it was not
      // made when they accepted.
      await this.ensureEmployeeNumber(onboarding);
    }
  }

  // The hire's real Employee ID, in the employer's series (TE-PWR-0013 …).
  // Made once, then left alone; a number taken by a simultaneous hire is
  // skipped and the next one tried.
  private async ensureEmployeeNumber(onboarding: OnboardingCase): Promise<string> {
    if (!onboarding.employeeId) {
      throw new ValidationFailedError('The employee record is created when they accept the offer.');
    }
    const employeeId = toId<EmployeeId>(onboarding.employeeId);
    const employee = await this.directory.getById(employeeId);
    if (!employee) throw new NotFoundError('Employee not found', { employeeId });
    if (!isPlaceholderEmployeeNumber(employee.employeeNumber)) return employee.employeeNumber;

    const series = await this.automation.employeeIdSeriesFor(onboarding);
    if (!series) {
      throw new ValidationFailedError(
        `${onboarding.employerName} has no employee ID code yet. Add it in Settings → Automations (for example PWR), then try again.`,
      );
    }
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const used = await this.directory.numbersWithPrefix(seriesPrefix(series.code));
      const candidate = formatEmployeeNumber(
        series.code,
        nextSequence(used, series.code, series.next),
      );
      try {
        const saved = await this.employees.changeEmployeeNumber(employeeId, candidate, null);
        return saved.employeeNumber;
      } catch (error) {
        if (!(error instanceof ConflictError) || attempt === 4) throw error;
      }
    }
    throw new ConflictError('Could not make an employee ID. Try again.');
  }

  private async resolveInvite(token: string): Promise<{ onboarding: OnboardingCase; user: User }> {
    const invite = this.inviteTokens.verify(token);
    return this.tenantContext.run(
      { organizationId: invite.organizationId, userId: null },
      async () => {
        const onboarding = await this.cases.findOne({
          where: { userId: invite.userId } as FindOptionsWhere<OnboardingCase>,
          order: { createdAt: 'DESC' },
        });
        const expired = 'This invite link is invalid or has expired. Ask Tethr HR for a new one.';
        if (!onboarding || onboarding.inviteNonce !== invite.nonce)
          throw new ValidationFailedError(expired);
        if (onboarding.status === 'declined' || onboarding.status === 'deactivated') {
          throw new ValidationFailedError('This onboarding has been closed.');
        }
        if (!onboarding.firstSignedInAt && onboarding.inviteExpiresAt.getTime() <= Date.now()) {
          throw new ValidationFailedError(expired);
        }
        const user = await this.auth.getUserById(invite.userId);
        if (user.status === 'disabled')
          throw new ValidationFailedError('This login has been switched off.');
        return { onboarding, user };
      },
    );
  }

  // The restricted portal login for the case. An email already tied to an
  // employee, or to a staff login that was switched off, gets none: the offer
  // is refused or its step blocked, with the reason, instead.
  private async preparePortalLogin(onboarding: OnboardingCase): Promise<OnboardingCase> {
    const user = await this.ensurePreHireLogin(onboarding.personalEmail);
    if (user) {
      await this.authorization.assignSystemRole(toId<UserId>(user.id), 'preHire');
    } else {
      this.logger.warn(
        `Offer ${onboarding.offerId}: the email already has a login that cannot be a portal login, so none was made.`,
      );
    }
    onboarding.userId = user ? toId<UserId>(user.id) : null;
    return this.cases.save(onboarding);
  }

  // Why the case has no portal login, in HR's words (recruitment checks the
  // same before it makes an offer).
  private async noPortalLoginReason(onboarding: OnboardingCase): Promise<string> {
    const taken = await this.offers.portalEmailConflict(
      onboarding.personalEmail,
      toId<OrganizationId>(onboarding.organizationId),
    );
    return taken ?? 'No portal login could be made for this email, so the offer can’t get a portal link.';
  }

  // The candidate opened the offer email's portal link before HR clicked Mark
  // sent: the email clearly went out, so the offer is recorded as sent now (on
  // the behalf of the person who made it) and the candidate can answer it.
  private async confirmOfferReceived(onboarding: OnboardingCase): Promise<OnboardingCase> {
    if (onboarding.status !== 'offerDraft') return onboarding;
    const offerStatus = await this.tenantContext.run(
      { organizationId: onboarding.hiringOrganizationId, userId: onboarding.issuedByUserId },
      async () => {
        try {
          return (await this.offers.send(onboarding.offerId)).offer.status;
        } catch (error) {
          // HR may have marked it sent at the same moment.
          const record = await this.offers.getOfferRecord(onboarding.offerId).catch(() => null);
          if (record) return record.offer.status;
          throw error;
        }
      },
    );
    if (offerStatus !== 'sent') {
      throw new ValidationFailedError('This offer is no longer available. Contact Tethr HR.');
    }
    onboarding.status = 'invited';
    const saved = await this.cases.save(onboarding);
    await this.audit.record({
      action: 'offerReceived',
      resourceType: 'onboarding_case',
      resourceId: saved.id,
      after: { offerId: saved.offerId },
    });
    return saved;
  }

  private async ensurePreHireLogin(email: string): Promise<User | null> {
    const existing = await this.auth.findUserByEmail(email);
    if (existing) {
      if (existing.employeeId) {
        return null;
      }
      if (existing.status !== 'disabled') return existing;
      // Switched off with an earlier offer to this email (withdrawn or
      // declined): this offer's link opens it again. A login holding any other
      // role was switched off for another reason and stays off.
      const portalOnly = await this.authorization.holdsOnlySystemRole(
        toId<UserId>(existing.id),
        'preHire',
      );
      return portalOnly ? this.auth.reopenUser(toId<UserId>(existing.id)) : null;
    }
    return this.auth.createUser({ email, password: placeholderPassword(), status: 'invited' });
  }

  private async close(
    onboarding: OnboardingCase,
    status: 'deactivated',
    reason: string,
  ): Promise<OnboardingCase> {
    onboarding.status = status;
    onboarding.deactivatedAt = new Date();
    onboarding.deactivationReason = reason;
    const saved = await this.cases.save(onboarding);
    if (saved.userId) await this.auth.disableUser(toId<UserId>(saved.userId));
    await this.audit.record({
      action: status,
      resourceType: 'onboarding_case',
      resourceId: saved.id,
      after: { reason },
    });
    return saved;
  }

  // Guard (operator), find the employer, then do the write there through the
  // audited platform switch.
  private async inEmployer<TResult>(
    offerId: string,
    purpose: string,
    work: (onboarding: OnboardingCase) => Promise<TResult>,
  ): Promise<TResult> {
    const employerId = await this.employerOfOffer(offerId);
    return this.platformScope.switchTo(
      { organizationId: employerId, purpose, resourceType: 'offer', resourceId: offerId },
      async () => {
        const onboarding = await this.findByOffer(offerId);
        if (!onboarding) throw new NotFoundError('This offer has no onboarding yet', { offerId });
        return work(onboarding);
      },
    );
  }

  private async employerOfOffer(offerId: string): Promise<OrganizationId> {
    await this.platformScope.assertOperator(PERMISSIONS.candidateManage);
    const record = await this.offers.getOfferRecord(offerId);
    if (!record.posting) throw new NotFoundError('The offer’s job posting is missing', { offerId });
    return toId<OrganizationId>(record.posting.sourceOrganizationId);
  }

  private findByOffer(offerId: string): Promise<OnboardingCase | null> {
    return this.cases.findOne({ where: { offerId } as FindOptionsWhere<OnboardingCase> });
  }

  // The portal login a deleted candidate used. The pre-hire role goes; so does
  // the link to their removed employee record. The login itself goes only when
  // it holds no other role here: an existing account that was reused for the
  // portal (someone testing with their own email) keeps working.
  private async removePortalLogin(userId: UserId, hiredEmployeeId: EmployeeId | null): Promise<void> {
    await this.authorization.removeSystemRole(userId, 'preHire');
    const user = await this.auth.getUserById(userId).catch(() => null);
    if (!user) return;
    if (hiredEmployeeId && user.employeeId === hiredEmployeeId) {
      await this.auth.updateUserEmployeeLink(userId, null);
    }
    if (!(await this.authorization.hasAnyRole(userId))) {
      await this.auth.deleteUser(userId);
    }
  }

  private requireUserId(): UserId {
    const userId = this.tenantContext.getUserId();
    if (!userId) throw new ValidationFailedError('Sign in first.');
    return userId;
  }
}

// The case's two monthly salaries from the offer: its own monthly amount in
// its currency, and the stated equivalent in the other of USD/PKR.
export const monthlySalaries = (
  monthlySalary: string,
  currency: string,
  equivalentMonthly: string | null,
): { monthlySalaryUsd: string | null; monthlySalaryPkr: string | null } => {
  const own = (Math.round(Number(monthlySalary) * 100) / 100).toFixed(2);
  const other =
    equivalentMonthly !== null && Number(equivalentMonthly) > 0
      ? Number(equivalentMonthly).toFixed(2)
      : null;
  switch (otherOfferCurrency(currency)) {
    case 'PKR':
      return { monthlySalaryUsd: own, monthlySalaryPkr: other };
    case 'USD':
      return { monthlySalaryUsd: other, monthlySalaryPkr: own };
    default:
      return { monthlySalaryUsd: null, monthlySalaryPkr: null };
  }
};

const splitFirstName = (fullName: string): string => fullName.trim().split(/\s+/)[0] ?? fullName;
