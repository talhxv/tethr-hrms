import { toId, type OrganizationId, type UserId } from '@hrms/shared';
import { Injectable } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';

import { UnauthenticatedError } from '../../common/errors';

import type { AccountInviteClaims } from './jwt-claims';

export type AccountInvite = {
  readonly userId: UserId;
  readonly organizationId: OrganizationId;
  readonly nonce: string;
};

const INVALID = 'This invite link is invalid or has expired';

// Mints and verifies account-invite links: a new login opens one to choose its
// first password. Same secret as sessions but a distinct `type` and no
// `sub`/`org`, so an invite can never be replayed as a session. The issuer keeps
// the nonce and compares it on redemption, which is how a re-sent invite
// retires the previous link.
@Injectable()
export class AccountInviteTokenService {
  constructor(private readonly jwtService: JwtService) {}

  // Valid until `expiresAt` exactly, so re-copying a link later never extends it.
  mint(invite: AccountInvite, expiresAt: Date): string {
    const claims: AccountInviteClaims = {
      type: 'account-invite',
      userId: invite.userId,
      organizationId: invite.organizationId,
      nonce: invite.nonce,
    };
    const seconds = Math.max(1, Math.floor((expiresAt.getTime() - Date.now()) / 1000));
    return this.jwtService.sign(claims, { expiresIn: seconds });
  }

  verify(token: string): AccountInvite {
    let claims: Partial<AccountInviteClaims>;
    try {
      claims = this.jwtService.verify<Partial<AccountInviteClaims>>(token);
    } catch {
      throw new UnauthenticatedError(INVALID);
    }
    if (
      claims.type !== 'account-invite' ||
      typeof claims.userId !== 'string' ||
      typeof claims.organizationId !== 'string' ||
      typeof claims.nonce !== 'string'
    ) {
      throw new UnauthenticatedError(INVALID);
    }
    return {
      userId: toId<UserId>(claims.userId),
      organizationId: toId<OrganizationId>(claims.organizationId),
      nonce: claims.nonce,
    };
  }
}
