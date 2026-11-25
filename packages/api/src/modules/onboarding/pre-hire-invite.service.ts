import { randomBytes } from 'node:crypto';

import { toId, type OrganizationId, type UserId } from '@hrms/shared';
import { Injectable } from '@nestjs/common';

import { AccountInviteTokenService } from '../../core/auth/account-invite-token.service';
import { ConfigService } from '../../core/config/config.service';

import type { OnboardingCase } from './entities/onboarding-case.entity';

export type InviteLink = { readonly url: string; readonly expiresAt: Date };

// Builds the pre-hire portal invite link for a case: a signed, single-purpose
// token carrying the case's current nonce, valid until the case's invite
// expiry. Shared by HR's "copy invite link" and the offer email the workflow
// sends.
@Injectable()
export class PreHireInviteService {
  constructor(
    private readonly tokens: AccountInviteTokenService,
    private readonly config: ConfigService,
  ) {}

  newNonce(): string {
    return randomBytes(16).toString('base64url');
  }

  newExpiry(): Date {
    const days = this.config.get('PRE_HIRE_OFFER_VALID_DAYS');
    return new Date(Date.now() + days * 24 * 60 * 60 * 1000);
  }

  // Null when the case has no login, or the invite has already expired.
  linkFor(onboarding: OnboardingCase): InviteLink | null {
    if (!onboarding.userId || onboarding.inviteExpiresAt.getTime() <= Date.now()) {
      return null;
    }
    const token = this.tokens.mint(
      {
        userId: toId<UserId>(onboarding.userId),
        organizationId: toId<OrganizationId>(onboarding.organizationId),
        nonce: onboarding.inviteNonce,
      },
      onboarding.inviteExpiresAt,
    );
    return { url: `${this.appUrl()}/invite/${token}`, expiresAt: onboarding.inviteExpiresAt };
  }

  private appUrl(): string {
    return (this.config.get('PUBLIC_APP_URL') ?? 'http://localhost:5173').replace(/\/+$/, '');
  }
}
