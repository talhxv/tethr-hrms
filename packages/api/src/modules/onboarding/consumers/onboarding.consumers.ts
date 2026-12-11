import type { DomainEvent } from '@hrms/shared';
import { Injectable, Logger, type OnModuleInit } from '@nestjs/common';

import { ConflictError } from '../../../common/errors';
import { EventBus } from '../../../core/events/event-bus.service';
import { IdempotencyService } from '../../../core/events/idempotency.service';
import { NotificationService } from '../../../core/notifications/notification.service';
import { TenantContextService } from '../../../core/tenancy/tenant-context.service';
import { OnboardingAutomationService } from '../onboarding-automation.service';
import { PreHireOnboardingService } from '../pre-hire-onboarding.service';

// The event hooks of pre-hire onboarding. Offer creation opens a draft case
// with the candidate's portal login and asks n8n for a Gmail draft that carries
// the portal link; offer.sent opens the offer for an answer; offer.withdrawn
// closes the case and the login. Each handler re-establishes the tenant from
// the event (the relay runs outside any request) and is idempotent on event id.
@Injectable()
export class OnboardingConsumers implements OnModuleInit {
  private readonly logger = new Logger(OnboardingConsumers.name);

  constructor(
    private readonly eventBus: EventBus,
    private readonly idempotency: IdempotencyService,
    private readonly tenantContext: TenantContextService,
    private readonly onboarding: PreHireOnboardingService,
    private readonly automation: OnboardingAutomationService,
    private readonly notifications: NotificationService,
  ) {}

  onModuleInit(): void {
    this.eventBus.register('offer.created', 'onboarding.open-case', (event) =>
      this.openCase(event),
    );
    this.eventBus.register('offer.sent', 'onboarding.prepare-portal', (event) =>
      this.offerWasSent(event),
    );
    this.eventBus.register('offer.withdrawn', 'onboarding.close-withdrawn', (event) =>
      this.offerWasWithdrawn(event),
    );
    this.eventBus.register('candidate.deleted', 'onboarding.remove-deleted-candidate', (event) =>
      this.candidateWasDeleted(event),
    );
    this.eventBus.register('onboarding.offerResponded', 'onboarding.settle-offer', (event) =>
      this.settleOffer(event),
    );
    this.eventBus.register('offer.accepted', 'onboarding.link-hire', (event) =>
      this.linkHire(event),
    );
    this.eventBus.register('form.submitted', 'onboarding.record-form', (event) =>
      this.recordForm(event),
    );
    this.eventBus.register('onboarding.automationRequested', 'onboarding.deliver-run', (event) =>
      this.deliverRun(event),
    );
    this.eventBus.register(
      'onboarding.documentsReady',
      'onboarding.notify-documents-ready',
      (event) => this.notifyDocumentsReady(event),
    );
  }

  // The contract and salary letter are ready: tell HR in Slack, with the
  // links, so the HR manager can open and review them. Slack is an external
  // side effect, so delivery is at-least-once (a retry may post twice).
  private async notifyDocumentsReady(event: DomainEvent): Promise<void> {
    if (event.name !== 'onboarding.documentsReady') return;
    await this.idempotency.runOnce('onboarding.notify-documents-ready', event, async () => {
      await this.notifications.sendSlack({
        templateKey: 'onboardingDocumentsReady',
        data: { ...event.payload },
      });
      this.logger.log(`Notified Slack: documents ready for case ${event.payload.onboardingCaseId}`);
    });
  }

  // Offer created (hiring workspace) → open the offer-draft case with the
  // candidate's portal login, and ask n8n to prepare the Gmail draft.
  private async openCase(event: DomainEvent): Promise<void> {
    if (event.name !== 'offer.created') return;
    const { offerId, createdByUserId } = event.payload;
    await this.idempotency.runOnce('onboarding.open-case', event, () =>
      this.tenantContext.run(
        { organizationId: event.tenantId, userId: createdByUserId },
        async () => {
          try {
            await this.onboarding.openFromOffer(offerId, createdByUserId);
          } catch (error) {
            // A login clash is a data problem for HR, not a retryable failure.
            if (error instanceof ConflictError) {
              this.logger.warn(`No pre-hire onboarding for offer ${offerId}: ${error.message}`);
              return;
            }
            throw error;
          }
        },
      ),
    );
  }

  // HR confirmed the Gmail draft was sent: the offer is out for an answer. The
  // safety open covers older offers whose creation event predates this
  // consumer.
  private async offerWasSent(event: DomainEvent): Promise<void> {
    if (event.name !== 'offer.sent') return;
    const { offerId, sentByUserId } = event.payload;
    await this.idempotency.runOnce('onboarding.prepare-portal', event, () =>
      this.tenantContext.run({ organizationId: event.tenantId, userId: sentByUserId }, async () => {
        await this.onboarding.openFromOffer(offerId, sentByUserId);
        await this.onboarding.markOfferSent(offerId);
      }),
    );
  }

  private async offerWasWithdrawn(event: DomainEvent): Promise<void> {
    if (event.name !== 'offer.withdrawn') return;
    const { offerId, withdrawnByUserId } = event.payload;
    await this.idempotency.runOnce('onboarding.close-withdrawn', event, () =>
      this.tenantContext.run({ organizationId: event.tenantId, userId: withdrawnByUserId }, () =>
        this.onboarding.closeForWithdrawnOffer(offerId),
      ),
    );
  }

  // HR deleted the candidate: their cases, runs, onboarding form and portal
  // login go too.
  private async candidateWasDeleted(event: DomainEvent): Promise<void> {
    if (event.name !== 'candidate.deleted') return;
    const { offers, deletedByUserId } = event.payload;
    await this.idempotency.runOnce('onboarding.remove-deleted-candidate', event, () =>
      this.tenantContext.run({ organizationId: event.tenantId, userId: deletedByUserId }, () =>
        this.onboarding.removeForDeletedCandidate(offers),
      ),
    );
  }

  private async settleOffer(event: DomainEvent): Promise<void> {
    if (event.name !== 'onboarding.offerResponded') return;
    await this.idempotency.runOnce('onboarding.settle-offer', event, () =>
      this.tenantContext.run({ organizationId: event.tenantId, userId: null }, () =>
        this.onboarding.settleOffer(event.payload),
      ),
    );
  }

  // offer.accepted is published inside the employer's workspace.
  private async linkHire(event: DomainEvent): Promise<void> {
    if (event.name !== 'offer.accepted') return;
    const { offerId, employeeId } = event.payload;
    await this.idempotency.runOnce('onboarding.link-hire', event, () =>
      this.tenantContext.run({ organizationId: event.tenantId, userId: null }, () =>
        this.onboarding.linkHiredEmployee(offerId, employeeId),
      ),
    );
  }

  private async recordForm(event: DomainEvent): Promise<void> {
    if (event.name !== 'form.submitted' || event.payload.target !== 'employeeIntake') return;
    const { submissionId } = event.payload;
    await this.idempotency.runOnce('onboarding.record-form', event, () =>
      this.tenantContext.run({ organizationId: event.tenantId, userId: null }, () =>
        this.onboarding.recordFormSubmission(submissionId),
      ),
    );
  }

  private async deliverRun(event: DomainEvent): Promise<void> {
    if (event.name !== 'onboarding.automationRequested') return;
    const { onboardingAutomationRunId } = event.payload;
    await this.idempotency.runOnce('onboarding.deliver-run', event, () =>
      this.tenantContext.run({ organizationId: event.tenantId, userId: null }, () =>
        this.automation.deliverRun(onboardingAutomationRunId),
      ),
    );
  }
}
