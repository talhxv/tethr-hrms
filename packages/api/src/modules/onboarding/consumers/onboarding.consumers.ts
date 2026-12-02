import type { DomainEvent } from '@hrms/shared';
import { Injectable, Logger, type OnModuleInit } from '@nestjs/common';

import { ConflictError } from '../../../common/errors';
import { EventBus } from '../../../core/events/event-bus.service';
import { IdempotencyService } from '../../../core/events/idempotency.service';
import { NotificationService } from '../../../core/notifications/notification.service';
import { TenantContextService } from '../../../core/tenancy/tenant-context.service';
import { OnboardingAutomationService } from '../onboarding-automation.service';
import { PreHireOnboardingService } from '../pre-hire-onboarding.service';

// The event hooks of pre-hire onboarding. Each re-establishes the tenant
// from the event (the relay runs outside any request) and is idempotent on the
// event id; the side effects that cannot join that transaction (webhooks,
// offer settlement) carry their own guards.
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
    this.eventBus.register('offer.sent', 'onboarding.open-case', (event) => this.openCase(event));
    this.eventBus.register('onboarding.offerResponded', 'onboarding.settle-offer', (event) =>
      this.settleOffer(event),
    );
    this.eventBus.register('offer.accepted', 'onboarding.link-hire', (event) => this.linkHire(event));
    this.eventBus.register('form.submitted', 'onboarding.record-form', (event) =>
      this.recordForm(event),
    );
    this.eventBus.register('onboarding.automationRequested', 'onboarding.deliver-run', (event) =>
      this.deliverRun(event),
    );
    this.eventBus.register('onboarding.documentsReady', 'onboarding.notify-documents-ready', (event) =>
      this.notifyDocumentsReady(event),
    );
  }

  // The contract, NDA and salary letter are ready: tell HR in Slack, with the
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

  // Offer sent (hiring workspace) → open the case and the pre-hire login in the
  // employer's workspace, acting as the person who sent the offer.
  private async openCase(event: DomainEvent): Promise<void> {
    if (event.name !== 'offer.sent') return;
    const { offerId, sentByUserId } = event.payload;
    await this.idempotency.runOnce('onboarding.open-case', event, () =>
      this.tenantContext.run({ organizationId: event.tenantId, userId: sentByUserId }, async () => {
        try {
          await this.onboarding.openFromOffer(offerId, sentByUserId);
        } catch (error) {
          // A login clash is a data problem for HR, not a retryable failure.
          if (error instanceof ConflictError) {
            this.logger.warn(`No pre-hire onboarding for offer ${offerId}: ${error.message}`);
            return;
          }
          throw error;
        }
      }),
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
