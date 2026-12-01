import type { DomainEvent } from '@hrms/shared';
import { Injectable, Logger, type OnModuleInit } from '@nestjs/common';

import { ConfigService } from '../../../core/config/config.service';
import { EventBus } from '../../../core/events/event-bus.service';
import { IdempotencyService } from '../../../core/events/idempotency.service';
import { NotificationService } from '../../../core/notifications/notification.service';

const CONSUMER_NAME = 'leads.notify-team';

// A new website lead, or a booked call, tells the Tethr team in Slack. Slack is
// an external side effect, so delivery is at-least-once: a retried event may
// notify twice. A failed post is retried by the outbox without touching the
// lead, which is already saved.
@Injectable()
export class LeadAlertsConsumer implements OnModuleInit {
  private readonly logger = new Logger(LeadAlertsConsumer.name);

  constructor(
    private readonly eventBus: EventBus,
    private readonly idempotency: IdempotencyService,
    private readonly notifications: NotificationService,
    private readonly config: ConfigService,
  ) {}

  onModuleInit(): void {
    this.eventBus.register('lead.captured', CONSUMER_NAME, (event) => this.handle(event));
    this.eventBus.register('lead.booked', CONSUMER_NAME, (event) => this.handle(event));
  }

  private async handle(event: DomainEvent): Promise<void> {
    if (event.name !== 'lead.captured' && event.name !== 'lead.booked') {
      return;
    }
    const appUrl = this.config.get('WEB_APP_URL').replace(/\/+$/, '');
    await this.idempotency.runOnce(CONSUMER_NAME, event, async () => {
      await this.notifications.sendSlack({
        templateKey: event.name === 'lead.captured' ? 'leadCaptured' : 'leadBooked',
        data: { ...event.payload, leadUrl: `${appUrl}/leads?lead=${event.payload.leadId}` },
      });
      this.logger.log(`Notified Slack: ${event.name} for lead ${event.payload.leadId}`);
    });
  }
}
