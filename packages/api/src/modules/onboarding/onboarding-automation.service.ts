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
import { DataSource, In, LessThanOrEqual, MoreThan, type FindOptionsWhere } from 'typeorm';

import { ConflictError, ValidationFailedError } from '../../common/errors';
import { AuditService } from '../../core/audit/audit.service';
import { ConfigService } from '../../core/config/config.service';
import { DomainEventPublisher } from '../../core/events/domain-event-publisher.service';
import { TenantContextService } from '../../core/tenancy/tenant-context.service';
import { TenantScopedRepository } from '../../core/tenancy/tenant-scoped.repository';
import { EmployeeDirectoryService } from '../employee';
import { FormsService } from '../forms/forms.service';

import { EMPLOYEE_ID_CODE_PATTERN, normalizeSeriesCode } from './employee-number';
import { OnboardingAutomationRun } from './entities/onboarding-automation-run.entity';
import { OnboardingAutomationSettings } from './entities/onboarding-automation-settings.entity';
import { OnboardingCase } from './entities/onboarding-case.entity';
import {
  buildPayload,
  CALLBACK_PATH,
  missingResult,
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
// back is marked failed (the workflow stopped without telling us) and HR can
// run it again.
const IN_FLIGHT_WINDOW_MS = 30 * 60 * 1000;
const NO_REPLY_MESSAGE =
  'No reply from the workflow within 30 minutes. Check the hr-alerts Slack channel, then run the step again or add the document by hand.';
// Kept on a still-open run when a callback was refused, so the expiry can say
// what the last reply got wrong.
const REFUSED_PREFIX = 'Callback refused: ';
const RUN_HISTORY_LIMIT = 20;

export type CallbackOutcome =
  | { readonly kind: 'unknownRun' }
  // The callback could not be used; the run stays open for a corrected one.
  | { readonly kind: 'refused'; readonly runId: string; readonly message: string }
  | {
      readonly kind: 'recorded';
      readonly runId: string;
      readonly step: OnboardingAutomationStep;
      readonly status: OnboardingAutomationRun['status'];
    };

export type OnboardingAutomationSettingsRecord = {
  readonly webhookUrl: string | null;
  // Employer workspace id -> the workflow's client id.
  readonly clientKeys: Readonly<Record<string, string>>;
  // Employer workspace id -> how its employee IDs are made.
  readonly employeeIdSeries: Readonly<
    Record<string, { readonly code: string; readonly next: number }>
  >;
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

  async listRuns(caseId: string): Promise<OnboardingAutomationRun[]> {
    await this.expireSilentRuns(caseId);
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
    const blocker = await this.workflowBlocker(onboarding, step);
    if (blocker) throw new ValidationFailedError(blocker);
    await this.expireSilentRuns(onboarding.id);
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
      throw new ConflictError(
        'This step is still running. Wait for it to finish before running it again.',
        {
          runId: inFlight.id,
        },
      );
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
      await this.failRun(
        run,
        null,
        'Onboarding automation was switched off before the step was sent.',
      );
      return;
    }

    const employee =
      run.step === 'contract' && onboarding.employeeId
        ? await this.directory.getById(toId<EmployeeId>(onboarding.employeeId))
        : null;
    // The offer email carries the portal link, so the candidate needs only
    // that one email. None once they have set up their login.
    const invite =
      run.step === 'offer' &&
      (onboarding.status === 'offerDraft' || onboarding.status === 'invited') &&
      onboarding.userId !== null &&
      !onboarding.firstSignedInAt
        ? this.invites.linkFor(onboarding)
        : null;
    if (
      run.step === 'offer' &&
      (onboarding.status === 'offerDraft' || onboarding.status === 'invited') &&
      onboarding.inviteExpiresAt.getTime() <= Date.now()
    ) {
      await this.failRun(run, null, 'The offer has expired. Extend it first, then send it again.');
      return;
    }
    const workflowClientId = settings.clientKeys?.[onboarding.organizationId]?.trim();
    if (!workflowClientId) {
      await this.failRun(run, null, missingClientMessage(onboarding.employerName));
      return;
    }
    const answers =
      run.step === 'contract' ? await this.intakeAnswers(onboarding.formSubmissionId) : null;
    const publicApiUrl = this.config.get('PUBLIC_API_URL')?.replace(/\/+$/, '') ?? null;

    const payload = buildPayload({
      runId: run.id,
      step: run.step,
      requestedAt: run.createdAt,
      workflowClientId,
      onboarding,
      employeeNumber: employee?.employeeNumber ?? null,
      answers,
      portalInviteUrl: invite?.url ?? null,
      callbackUrl: publicApiUrl ? `${publicApiUrl}${CALLBACK_PATH}` : null,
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
  // nothing and answers with the current state. A "worked" reply without the
  // step's document is refused and leaves the run open, so a corrected
  // callback still lands, instead of HR seeing success with nothing to open.
  async completeRun(callback: OnboardingAutomationCallback): Promise<CallbackOutcome> {
    // The one unscoped read in this module: the callback arrives without a
    // session, so the run id (bearer-authenticated, a random UUID) is what
    // establishes the tenant. Everything after it runs scoped to that tenant.
    const located = await this.runs.unsafeRepository.findOne({
      where: { id: callback.runId } as FindOptionsWhere<OnboardingAutomationRun>,
    });
    if (!located) return { kind: 'unknownRun' };
    const organizationId: OrganizationId = located.organizationId;

    return this.tenantContext.run(
      { organizationId, userId: null },
      async (): Promise<CallbackOutcome> => {
        const run = await this.runs.findById(located.id);
        if (!run) return { kind: 'unknownRun' };
        if (run.status === 'succeeded' || run.status === 'failed') {
          return { kind: 'recorded', runId: run.id, step: run.step, status: run.status };
        }
        const refusal = missingResult(run.step, callback);
        if (refusal) {
          // Only on a run still waiting, so it can never overwrite a corrected
          // callback that landed at the same moment.
          await this.dataSource.manager.update(
            OnboardingAutomationRun,
            { id: run.id, organizationId, status: In(['queued', 'delivered']) },
            { message: `${REFUSED_PREFIX}${refusal}` },
          );
          this.logger.warn(`Refused a callback for ${run.step} run ${run.id}: ${refusal}`);
          return { kind: 'refused', runId: run.id, message: refusal };
        }
        const onboarding = await this.cases.findById(run.caseId);
        const completedAt = new Date();
        const claimed = await this.dataSource.transaction(async (manager) => {
          // Only the first callback for a run wins, so a repeated or concurrent
          // one cannot announce the documents twice.
          const update = await manager.update(
            OnboardingAutomationRun,
            { id: run.id, organizationId, status: In(['queued', 'delivered']) },
            {
              status: callback.status,
              completedAt,
              documentUrl: callback.documentUrl ?? run.documentUrl,
              message: callback.message,
            },
          );
          if (!update.affected) return false;
          if (onboarding) {
            // Whatever the workflow did file is kept, even when a later part of
            // the step failed, so HR sees it instead of hunting in Drive.
            applyDocuments(onboarding, run.step, callback);
            await manager.save(onboarding);
            if (callback.status === 'succeeded' && run.step === 'contract') {
              await this.publisher.publishWithin(manager, {
                name: 'onboarding.documentsReady',
                payload: {
                  onboardingCaseId: toId<OnboardingCaseId>(onboarding.id),
                  onboardingAutomationRunId: toId<OnboardingAutomationRunId>(run.id),
                  candidateName: onboarding.candidateName,
                  employerName: onboarding.employerName,
                  jobTitle: onboarding.jobTitle,
                  contractUrl: onboarding.contractUrl,
                  ndaUrl: onboarding.ndaUrl,
                  salaryLetterUrl: onboarding.salaryLetterUrl,
                  documentsFolderUrl: onboarding.documentsFolderUrl,
                  note: callback.message,
                },
              });
            }
          }
          return true;
        });
        if (!claimed) {
          const current = await this.runs.findById(run.id);
          return {
            kind: 'recorded',
            runId: run.id,
            step: run.step,
            status: current?.status ?? run.status,
          };
        }
        run.status = callback.status;
        await this.audit.record({
          action: 'completeAutomation',
          resourceType: 'onboarding_automation_run',
          resourceId: run.id,
          after: { caseId: run.caseId, step: run.step, status: run.status },
        });
        return { kind: 'recorded', runId: run.id, step: run.step, status: run.status };
      },
    );
  }

  // ---- Settings (kept in the hiring workspace; caller is there) ----

  async getSettings(): Promise<OnboardingAutomationSettingsRecord> {
    return this.toSettingsRecord(await this.findSettingsRow());
  }

  async updateSettings(input: {
    readonly webhookUrl: string | null;
    readonly enabled: boolean;
    readonly clientKeys?: Readonly<Record<string, string>> | null;
    readonly employeeIdSeries?: Readonly<
      Record<string, { readonly code: string; readonly next: number }>
    > | null;
    readonly userId: UserId;
  }): Promise<OnboardingAutomationSettingsRecord> {
    const webhookUrl = input.webhookUrl?.trim() || null;
    if (webhookUrl !== null) this.assertWebhookUrl(webhookUrl);
    if (input.enabled && webhookUrl === null) {
      throw new ValidationFailedError('Add the workflow webhook URL before turning automation on.');
    }
    const row =
      (await this.findSettingsRow()) ?? this.settings.create({ webhookUrl: null, enabled: false });
    const before = {
      webhookUrl: row.webhookUrl,
      enabled: row.enabled,
      clientKeys: row.clientKeys,
      employeeIdSeries: row.employeeIdSeries,
    };
    row.webhookUrl = webhookUrl;
    row.enabled = input.enabled;
    if (input.clientKeys) row.clientKeys = normalizeClientKeys(input.clientKeys);
    if (input.employeeIdSeries) row.employeeIdSeries = normalizeSeries(input.employeeIdSeries);
    row.updatedByUserId = input.userId;
    const saved = await this.settings.save(row);
    await this.audit.record({
      action: 'update',
      resourceType: 'onboarding_automation_settings',
      resourceId: saved.id,
      before,
      after: {
        webhookUrl: saved.webhookUrl,
        enabled: saved.enabled,
        clientKeys: saved.clientKeys,
        employeeIdSeries: saved.employeeIdSeries,
      },
    });
    return this.getSettings();
  }

  // How the hire's employer makes employee IDs, or null when it is not set up.
  async employeeIdSeriesFor(
    onboarding: Pick<OnboardingCase, 'organizationId' | 'hiringOrganizationId'>,
  ): Promise<{ readonly code: string; readonly next: number } | null> {
    const settings = await this.settingsIn(onboarding.hiringOrganizationId);
    return settings.employeeIdSeries[onboarding.organizationId] ?? null;
  }

  // What would stop the workflow from finishing this step, checked BEFORE it
  // is sent. The workflow has no fallback for an unknown client or employment
  // type and never checks part-time dates, so without these it would stop
  // silently or print blanks. Null when the step can go.
  async workflowBlocker(
    onboarding: OnboardingCase,
    step: OnboardingAutomationStep,
  ): Promise<string | null> {
    const settings = await this.settingsIn(onboarding.hiringOrganizationId);
    return stepBlocker(onboarding, step, settings.clientKeys);
  }

  // A step that could not be sent at all (e.g. the offer went out before the
  // salaries were complete): kept as a failed run so HR sees why.
  async recordBlockedRun(
    onboarding: OnboardingCase,
    step: OnboardingAutomationStep,
    userId: UserId | null,
    message: string,
  ): Promise<OnboardingAutomationRun> {
    return this.runs.save(
      this.runs.create({
        caseId: onboarding.id,
        step,
        status: 'failed',
        triggeredByUserId: userId,
        deliveredAt: null,
        completedAt: new Date(),
        responseStatus: null,
        documentUrl: null,
        message,
      }),
    );
  }

  // ---- Internals ----

  // Runs that were handed over (or never left the outbox) and got no answer
  // within the window are closed as failed, so HR is not left waiting.
  private async expireSilentRuns(caseId: string): Promise<void> {
    const cutoff = new Date(Date.now() - IN_FLIGHT_WINDOW_MS);
    const silent = await this.runs.find({
      where: {
        caseId,
        status: In(['queued', 'delivered']),
        createdAt: LessThanOrEqual(cutoff),
      } as FindOptionsWhere<OnboardingAutomationRun>,
    });
    for (const run of silent) {
      const refused = run.message?.startsWith(REFUSED_PREFIX)
        ? ` The last reply was refused: ${run.message.slice(REFUSED_PREFIX.length)}`
        : '';
      await this.failRun(run, run.responseStatus, `${NO_REPLY_MESSAGE}${refused}`);
    }
  }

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

  private async settingsIn(
    organizationId: OrganizationId,
  ): Promise<OnboardingAutomationSettingsRecord> {
    return this.toSettingsRecord(await this.settingsRowIn(organizationId));
  }

  // A read of the hiring workspace's settings from a consumer running in the
  // employer's workspace: configuration only, no personal data.
  private settingsRowIn(
    organizationId: OrganizationId,
  ): Promise<OnboardingAutomationSettings | null> {
    return this.tenantContext.run({ organizationId, userId: null }, () => this.findSettingsRow());
  }

  private findSettingsRow(): Promise<OnboardingAutomationSettings | null> {
    return this.settings.findOne({ where: {} });
  }

  private toSettingsRecord(
    row: OnboardingAutomationSettings | null,
  ): OnboardingAutomationSettingsRecord {
    const secretConfigured = Boolean(this.config.get('ONBOARDING_AUTOMATION_SECRET'));
    const webhookUrl = row?.webhookUrl ?? null;
    const enabled = row?.enabled ?? false;
    return {
      webhookUrl,
      clientKeys: row?.clientKeys ?? {},
      employeeIdSeries: row?.employeeIdSeries ?? {},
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
    if (holdsSeveralAddresses(value)) {
      throw new ValidationFailedError(
        'The webhook URL holds more than one address. Clear the box and paste the URL once.',
      );
    }
    const httpsRequired = this.config.get('NODE_ENV') === 'production';
    if (url.protocol !== 'https:' && (httpsRequired || url.protocol !== 'http:')) {
      throw new ValidationFailedError(
        httpsRequired
          ? 'The webhook URL must start with https://.'
          : 'The webhook URL must be http(s).',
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

// Where a step's documents land on the case. The contract step files the
// contract (documentUrl) and the salary letter in one go (and an NDA link, if
// a workflow ever sends one; none is in use).
export const applyDocuments = (
  onboarding: OnboardingCase,
  step: OnboardingAutomationStep,
  callback: Pick<
    OnboardingAutomationCallback,
    'documentUrl' | 'gmailDraftUrl' | 'ndaUrl' | 'salaryLetterUrl' | 'documentsFolderUrl'
  >,
): void => {
  if (callback.documentUrl) {
    if (step === 'offer') onboarding.offerLetterUrl = callback.documentUrl;
    if (step === 'contract') {
      onboarding.contractUrl = callback.documentUrl;
      // New documents go to HR for review first; they are sent again by hand.
      onboarding.contractSentAt = null;
    }
  }
  if (step === 'offer' && callback.gmailDraftUrl) {
    onboarding.offerDraftUrl = callback.gmailDraftUrl;
  }
  if (callback.ndaUrl) onboarding.ndaUrl = callback.ndaUrl;
  if (callback.salaryLetterUrl) onboarding.salaryLetterUrl = callback.salaryLetterUrl;
  if (callback.documentsFolderUrl) onboarding.documentsFolderUrl = callback.documentsFolderUrl;
};

const missingClientMessage = (employerName: string): string =>
  `${employerName} is not linked to a workflow client yet. An admin can add its client id in Settings → Automations.`;

const normalizeSeries = (
  input: Readonly<Record<string, { readonly code: string; readonly next: number }>>,
): Record<string, { code: string; next: number }> => {
  const result: Record<string, { code: string; next: number }> = {};
  for (const [organizationId, series] of Object.entries(input)) {
    const code = normalizeSeriesCode(series.code);
    if (code === '') continue;
    if (!EMPLOYEE_ID_CODE_PATTERN.test(code)) {
      throw new ValidationFailedError(
        'Use 2 to 6 letters or digits for an employee ID code, such as PWR.',
      );
    }
    if (!Number.isInteger(series.next) || series.next < 1 || series.next > 999_999) {
      throw new ValidationFailedError('The next employee number must be a whole number from 1 up.');
    }
    result[organizationId.trim()] = { code, next: series.next };
  }
  const codes = Object.values(result).map((series) => series.code);
  if (new Set(codes).size !== codes.length) {
    throw new ValidationFailedError('Two employers share an employee ID code. Each needs its own.');
  }
  return result;
};

const normalizeClientKeys = (input: Readonly<Record<string, string>>): Record<string, string> =>
  Object.fromEntries(
    Object.entries(input)
      .map(([organizationId, clientId]) => [organizationId.trim(), clientId.trim()] as const)
      .filter(([organizationId, clientId]) => organizationId.length > 0 && clientId.length > 0),
  );

// A second URL pasted onto the first (or a space between two) still parses as
// one URL, but the workflow answers it with 404, so it is refused on save.
export const holdsSeveralAddresses = (value: string): boolean => {
  const trimmed = value.trim();
  const first = trimmed.indexOf('://');
  return /\s/.test(trimmed) || (first !== -1 && trimmed.indexOf('://', first + 3) !== -1);
};

// The workflow-fit rules, pure so they are unit tested. Mirrors what the
// workflow's branches can actually handle.
export const stepBlocker = (
  onboarding: Pick<
    OnboardingCase,
    | 'organizationId'
    | 'hiringOrganizationId'
    | 'employerName'
    | 'employmentBasis'
    | 'partTimeStartDate'
    | 'partTimeEndDate'
    | 'monthlySalary'
    | 'documentsFolderUrl'
  >,
  step: OnboardingAutomationStep,
  clientKeys: Readonly<Record<string, string>>,
): string | null => {
  if (!clientKeys[onboarding.organizationId]?.trim()) {
    return missingClientMessage(onboarding.employerName);
  }
  // Only the offer's own currency is needed: the workflow works out the other.
  if (!(Number(onboarding.monthlySalary ?? 0) > 0)) {
    return 'Add the monthly salary first. The letters print it.';
  }
  const clientSide = onboarding.organizationId !== onboarding.hiringOrganizationId;
  if (step === 'contract' && clientSide) {
    if (onboarding.employmentBasis === 'intern') {
      return `There is no contract template for an intern placed at ${onboarding.employerName}. Prepare this contract by hand and save it in their Google Drive folder.`;
    }
    if (
      onboarding.employmentBasis === 'partTime' &&
      (!onboarding.partTimeStartDate || !onboarding.partTimeEndDate)
    ) {
      return 'Add the part-time start and end dates first. The part-time contract prints them.';
    }
  }
  if (step === 'contract' && !onboarding.documentsFolderUrl) {
    return 'The contract and salary letter are saved in their Drive folder. Run the offer step first, or add the folder link by hand.';
  }
  return null;
};
