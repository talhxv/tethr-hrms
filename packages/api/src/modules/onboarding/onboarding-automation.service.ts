import {
  toId,
  type EmployeeId,
  type OnboardingAutomationRunId,
  type OnboardingAutomationStep,
  type OnboardingCaseId,
  type OrganizationId,
  type UserId,
} from '@hrms/shared';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, In, MoreThan, type FindOptionsWhere } from 'typeorm';

import { ConflictError, ValidationFailedError } from '../../common/errors';
import { AuditService } from '../../core/audit/audit.service';
import { ConfigService } from '../../core/config/config.service';
import { DomainEventPublisher } from '../../core/events/domain-event-publisher.service';
import { TenantContextService } from '../../core/tenancy/tenant-context.service';
import { TenantScopedRepository } from '../../core/tenancy/tenant-scoped.repository';
import { EmployeeDirectoryService } from '../employee';
import { FormsService } from '../forms/forms.service';

import { OnboardingAutomationRun } from './entities/onboarding-automation-run.entity';
import { OnboardingAutomationSettings } from './entities/onboarding-automation-settings.entity';
import { OnboardingCase } from './entities/onboarding-case.entity';
import {
  buildPayload,
  CALLBACK_PATH,
  type IntakeAnswers,
  type OnboardingAutomationCallback,
} from './onboarding-automation.contract';
import { OnboardingAutomationDispatcher } from './onboarding-automation.dispatcher';
import {
  ONBOARDING_AUTOMATION_RUN_REPOSITORY,
  ONBOARDING_AUTOMATION_SETTINGS_REPOSITORY,
  ONBOARDING_CASE_REPOSITORY,
} from './onboarding.tokens';
import { PreHireInviteService } from './pre-hire-invite.service';

// A step still waiting on the workflow blocks the same step for this long, so a
// double click cannot send a letter twice. After it, a run that never reported
// back no longer blocks.
const IN_FLIGHT_WINDOW_MS = 10 * 60 * 1000;
const RUN_HISTORY_LIMIT = 20;

export type OnboardingAutomationSettingsRecord = {
  readonly webhookUrl: string | null;
  readonly enabled: boolean;
  readonly secretConfigured: boolean;
  readonly callbackPath: string;
  readonly ready: boolean;
};

// The HRMS side of the onboarding workflow (n8n): per-workspace wiring (kept in
// the hiring workspace), document-step runs (kept next to the case, in the
// employer's workspace), delivery through the outbox, and the callback. The
// workflow owns how a letter is made and sent; the HRMS owns when, for whom,
// and what came back.
@Injectable()
export class OnboardingAutomationService {
  private readonly logger = new Logger(OnboardingAutomationService.name);

  constructor(
    @Inject(ONBOARDING_CASE_REPOSITORY)
    private readonly cases: TenantScopedRepository<OnboardingCase>,
    @Inject(ONBOARDING_AUTOMATION_RUN_REPOSITORY)
    private readonly runs: TenantScopedRepository<OnboardingAutomationRun>,
    @Inject(ONBOARDING_AUTOMATION_SETTINGS_REPOSITORY)
    private readonly settings: TenantScopedRepository<OnboardingAutomationSettings>,
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly publisher: DomainEventPublisher,
    private readonly audit: AuditService,
    private readonly tenantContext: TenantContextService,
    private readonly config: ConfigService,
    private readonly directory: EmployeeDirectoryService,
    private readonly forms: FormsService,
    private readonly invites: PreHireInviteService,
    private readonly dispatcher: OnboardingAutomationDispatcher,
  ) {}

  // ---- Runs (caller is in the employer's workspace) ----

  listRuns(caseId: string): Promise<OnboardingAutomationRun[]> {
    return this.runs.find({
      where: { caseId } as FindOptionsWhere<OnboardingAutomationRun>,
      order: { createdAt: 'DESC' },
      take: RUN_HISTORY_LIMIT,
    });
  }

  // Whether runs can go out for a case hired from `hiringOrganizationId`.
  async isReadyFor(hiringOrganizationId: OrganizationId): Promise<boolean> {
    return (await this.settingsIn(hiringOrganizationId)).ready;
  }

  async requestRun(
    onboarding: OnboardingCase,
    step: OnboardingAutomationStep,
    userId: UserId | null,
  ): Promise<OnboardingAutomationRun> {
    const settings = await this.settingsIn(onboarding.hiringOrganizationId);
    if (!settings.secretConfigured) {
      throw new ValidationFailedError(
        'Onboarding automation is not set up on the server yet (missing shared secret).',
      );
    }
    if (!settings.enabled || !settings.webhookUrl) {
      throw new ValidationFailedError(
        'Onboarding automation is switched off. An admin can turn it on in Settings → Automations.',
      );
    }
    if (onboarding.status === 'deactivated' || onboarding.status === 'declined') {
      throw new ValidationFailedError('This onboarding is closed.');
    }
    const since = new Date(Date.now() - IN_FLIGHT_WINDOW_MS);
    const inFlight = await this.runs.findOne({
      where: {
        caseId: onboarding.id,
        step,
        status: In(['queued', 'delivered']),
        createdAt: MoreThan(since),
      } as FindOptionsWhere<OnboardingAutomationRun>,
    });
    if (inFlight) {
      throw new ConflictError('This step is still running. Wait for it to finish before running it again.', {
        runId: inFlight.id,
      });
    }

    const organizationId = this.tenantContext.getOrganizationId();
    const run = await this.dataSource.transaction(async (manager) => {
      const created = await manager.save(
        manager.create(OnboardingAutomationRun, {
          organizationId,
          caseId: onboarding.id,
          step,
          status: 'queued',
          triggeredByUserId: userId,
          deliveredAt: null,
          completedAt: null,
          responseStatus: null,
          documentUrl: null,
          message: null,
        }),
      );
      await this.publisher.publishWithin(manager, {
        name: 'onboarding.automationRequested',
        payload: {
          onboardingAutomationRunId: toId<OnboardingAutomationRunId>(created.id),
          onboardingCaseId: toId<OnboardingCaseId>(onboarding.id),
          step,
        },
      });
      return created;
    });
    await this.audit.record({
      action: 'runAutomation',
      resourceType: 'onboarding_automation_run',
      resourceId: run.id,
      after: { caseId: onboarding.id, step },
    });
    return run;
  }

  // Outbox consumer side (employer's workspace). A failed delivery is recorded
  // on the run rather than retried, so a letter is never sent twice behind HR's
  // back.
  async deliverRun(runId: string): Promise<void> {
    const run = await this.runs.findById(runId);
    if (!run || run.status !== 'queued') return;
    const onboarding = await this.cases.findById(run.caseId);
    if (!onboarding) {
      await this.failRun(run, null, 'The onboarding record no longer exists.');
      return;
    }

    const secret = this.config.get('ONBOARDING_AUTOMATION_SECRET');
    const settings = await this.settingsRowIn(onboarding.hiringOrganizationId);
    if (!secret || !settings?.enabled || !settings.webhookUrl) {
      await this.failRun(run, null, 'Onboarding automation was switched off before the step was sent.');
      return;
    }

    const employee = onboarding.employeeId
      ? await this.directory.getById(toId<EmployeeId>(onboarding.employeeId))
      : null;
    // The offer email carries the portal invite while the candidate has not
    // set up their login yet.
    const invite =
      run.step === 'offer' && onboarding.status === 'invited' && !onboarding.firstSignedInAt
        ? this.invites.linkFor(onboarding)
        : null;
    if (run.step === 'offer' && onboarding.status === 'invited' && onboarding.inviteExpiresAt.getTime() <= Date.now()) {
      await this.failRun(run, null, 'The offer has expired. Extend it first, then send it again.');
      return;
    }
    const answers = await this.intakeAnswers(onboarding.formSubmissionId);

    const payload = buildPayload({
      runId: run.id,
      step: run.step,
      requestedAt: run.createdAt,
      requestedByUserId: run.triggeredByUserId,
      employerOrganizationId: onboarding.organizationId,
      onboarding,
      employee: employee ? { id: employee.id, employeeNumber: employee.employeeNumber } : null,
      answers,
      invite,
      publicApiUrl: this.config.get('PUBLIC_API_URL')?.replace(/\/+$/, '') ?? null,
    });

    const result = await this.dispatcher.deliver({
      webhookUrl: settings.webhookUrl,
      secret,
      runId: run.id,
      body: JSON.stringify(payload),
    });
    if (!result.delivered) {
      await this.failRun(run, result.responseStatus, result.error);
      return;
    }
    run.status = 'delivered';
    run.deliveredAt = new Date();
    run.responseStatus = result.responseStatus;
    await this.runs.save(run);
    this.logger.log(`Delivered onboarding step ${run.step} (run ${run.id})`);
  }

  // The workflow reports back. Authenticated by the controller; the run id sets
  // the tenant. Idempotent: a repeated callback for a finished run changes
  // nothing and answers with the current state.
  async completeRun(callback: OnboardingAutomationCallback): Promise<{
    readonly runId: string;
    readonly step: OnboardingAutomationStep;
    readonly status: OnboardingAutomationRun['status'];
  } | null> {
    // The one unscoped read in this module: the callback arrives without a
    // session, so the run id (bearer-authenticated, a random UUID) is what
    // establishes the tenant. Everything after it runs scoped to that tenant.
    const located = await this.runs.unsafeRepository.findOne({
      where: { id: callback.runId } as FindOptionsWhere<OnboardingAutomationRun>,
    });
    if (!located) return null;
    const organizationId: OrganizationId = located.organizationId;

    return this.tenantContext.run({ organizationId, userId: null }, async () => {
      const run = await this.runs.findById(located.id);
      if (!run) return null;
      if (run.status === 'succeeded' || run.status === 'failed') {
        return { runId: run.id, step: run.step, status: run.status };
      }
      run.status = callback.status;
      run.completedAt = new Date();
      run.documentUrl = callback.documentUrl ?? run.documentUrl;
      run.message = callback.message;
      await this.runs.save(run);

      if (callback.status === 'succeeded') {
        const onboarding = await this.cases.findById(run.caseId);
        if (onboarding) {
          applyDocuments(onboarding, run.step, callback);
          await this.cases.save(onboarding);
        }
      }
      await this.audit.record({
        action: 'completeAutomation',
        resourceType: 'onboarding_automation_run',
        resourceId: run.id,
        after: { caseId: run.caseId, step: run.step, status: run.status },
      });
      return { runId: run.id, step: run.step, status: run.status };
    });
  }

  // ---- Settings (kept in the hiring workspace; caller is there) ----

  async getSettings(): Promise<OnboardingAutomationSettingsRecord> {
    return this.toSettingsRecord(await this.findSettingsRow());
  }

  async updateSettings(input: {
    readonly webhookUrl: string | null;
    readonly enabled: boolean;
    readonly userId: UserId;
  }): Promise<OnboardingAutomationSettingsRecord> {
    const webhookUrl = input.webhookUrl?.trim() || null;
    if (webhookUrl !== null) this.assertWebhookUrl(webhookUrl);
    if (input.enabled && webhookUrl === null) {
      throw new ValidationFailedError('Add the workflow webhook URL before turning automation on.');
    }
    const row =
      (await this.findSettingsRow()) ?? this.settings.create({ webhookUrl: null, enabled: false });
    const before = { webhookUrl: row.webhookUrl, enabled: row.enabled };
    row.webhookUrl = webhookUrl;
    row.enabled = input.enabled;
    row.updatedByUserId = input.userId;
    const saved = await this.settings.save(row);
    await this.audit.record({
      action: 'update',
      resourceType: 'onboarding_automation_settings',
      resourceId: saved.id,
      before,
      after: { webhookUrl: saved.webhookUrl, enabled: saved.enabled },
    });
    return this.getSettings();
  }

  // ---- Internals ----

  // The onboarding-form answers the letters need (CNIC, address, bank branch),
  // read through the forms module's published interface.
  private async intakeAnswers(submissionId: string | null): Promise<IntakeAnswers | null> {
    if (!submissionId) return null;
    try {
      const { submission } = await this.forms.getSubmissionForProjection(toId(submissionId));
      return submission.answers as IntakeAnswers;
    } catch {
      return null;
    }
  }

  private async settingsIn(organizationId: OrganizationId): Promise<OnboardingAutomationSettingsRecord> {
    return this.toSettingsRecord(await this.settingsRowIn(organizationId));
  }

  // A read of the hiring workspace's settings from a consumer running in the
  // employer's workspace: configuration only, no personal data.
  private settingsRowIn(organizationId: OrganizationId): Promise<OnboardingAutomationSettings | null> {
    return this.tenantContext.run({ organizationId, userId: null }, () => this.findSettingsRow());
  }

  private findSettingsRow(): Promise<OnboardingAutomationSettings | null> {
    return this.settings.findOne({ where: {} });
  }

  private toSettingsRecord(row: OnboardingAutomationSettings | null): OnboardingAutomationSettingsRecord {
    const secretConfigured = Boolean(this.config.get('ONBOARDING_AUTOMATION_SECRET'));
    const webhookUrl = row?.webhookUrl ?? null;
    const enabled = row?.enabled ?? false;
    return {
      webhookUrl,
      enabled,
      secretConfigured,
      callbackPath: CALLBACK_PATH,
      ready: secretConfigured && enabled && webhookUrl !== null,
    };
  }

  private assertWebhookUrl(value: string): void {
    let url: URL;
    try {
      url = new URL(value);
    } catch {
      throw new ValidationFailedError('The webhook URL is not a valid URL.');
    }
    const httpsRequired = this.config.get('NODE_ENV') === 'production';
    if (url.protocol !== 'https:' && (httpsRequired || url.protocol !== 'http:')) {
      throw new ValidationFailedError(
        httpsRequired ? 'The webhook URL must start with https://.' : 'The webhook URL must be http(s).',
      );
    }
  }

  private async failRun(
    run: OnboardingAutomationRun,
    responseStatus: number | null,
    message: string | null,
  ): Promise<void> {
    run.status = 'failed';
    run.completedAt = new Date();
    run.responseStatus = responseStatus;
    run.message = message;
    await this.runs.save(run);
    this.logger.warn(`Onboarding step ${run.step} (run ${run.id}) failed: ${message ?? 'unknown'}`);
  }
}

// Where a step's document lands on the case.
export const applyDocuments = (
  onboarding: OnboardingCase,
  step: OnboardingAutomationStep,
  callback: Pick<OnboardingAutomationCallback, 'documentUrl' | 'ndaUrl' | 'documentsFolderUrl'>,
): void => {
  if (callback.documentUrl) {
    if (step === 'offer') onboarding.offerLetterUrl = callback.documentUrl;
    if (step === 'contract') onboarding.contractUrl = callback.documentUrl;
    if (step === 'salaryLetter') onboarding.salaryLetterUrl = callback.documentUrl;
  }
  if (callback.ndaUrl) onboarding.ndaUrl = callback.ndaUrl;
  if (callback.documentsFolderUrl) onboarding.documentsFolderUrl = callback.documentsFolderUrl;
};
