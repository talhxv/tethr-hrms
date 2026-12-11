import { Global, Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';

import { DomainEventPublisher } from './domain-event-publisher.service';
import { EventBus } from './event-bus.service';
import { IdempotencyService } from './idempotency.service';
import { OutboxMessage } from './outbox-message.entity';
import { OutboxRelayRunner } from './outbox-relay.runner';
import { OutboxRelay } from './outbox-relay.service';
import { ProcessedEvent } from './processed-event.entity';
import { RemovalGuards } from './removal-guards.service';

// Global so any module can publish events, register idempotent consumers and
// register removal guards without re-importing the plumbing.
@Global()
@Module({
  imports: [TypeOrmModule.forFeature([OutboxMessage, ProcessedEvent])],
  providers: [
    DomainEventPublisher,
    EventBus,
    IdempotencyService,
    OutboxRelay,
    OutboxRelayRunner,
    RemovalGuards,
  ],
  exports: [DomainEventPublisher, EventBus, IdempotencyService, RemovalGuards],
})
export class EventsModule {}
