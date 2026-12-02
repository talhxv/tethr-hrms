import { createHash, timingSafeEqual } from 'node:crypto';

import { Injectable, type CanActivate, type ExecutionContext } from '@nestjs/common';

import { UnauthenticatedError } from '../../common/errors';
import { ConfigService } from '../../core/config/config.service';

type RequestLike = {
  readonly headers: Readonly<Record<string, string | string[] | undefined>>;
};

const digest = (value: string): Buffer => createHash('sha256').update(value).digest();

// Admits the tethrhq.com server only: `Authorization: Bearer
// <WEBSITE_LEADS_TOKEN>`. With no secret configured, nothing gets in. Hashing
// both sides gives the constant-time comparison equal-length inputs.
@Injectable()
export class WebsiteLeadsGuard implements CanActivate {
  constructor(private readonly config: ConfigService) {}

  canActivate(context: ExecutionContext): boolean {
    const secret = this.config.get('WEBSITE_LEADS_TOKEN');
    const header = context.switchToHttp().getRequest<RequestLike>().headers['authorization'];
    if (
      !secret ||
      typeof header !== 'string' ||
      !timingSafeEqual(digest(header), digest(`Bearer ${secret}`))
    ) {
      throw new UnauthenticatedError();
    }
    return true;
  }
}
