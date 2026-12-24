import { CanActivate, createParamDecorator, ExecutionContext, Injectable } from '@nestjs/common';
import type { Request } from 'express';
import { check, id } from '../../common/check';
import { AuthRepository } from './auth.repository';
import { AuthService } from './auth.service';

type ScopedRequest = Request & { chatOwnerId?: number };

export const ChatOwner = createParamDecorator((_data: unknown, context: ExecutionContext) => {
  const owner = context.switchToHttp().getRequest<ScopedRequest>().chatOwnerId;
  check(owner !== undefined, 401, 'Login required');
  return owner;
});

@Injectable()
export class ChatOwnerGuard implements CanActivate {
  constructor(
    private readonly auth: AuthService,
    private readonly repository: AuthRepository,
  ) {}

  async canActivate(context: ExecutionContext) {
    const req = context.switchToHttp().getRequest<ScopedRequest>();
    const session = /^\/api\/sessions(?:\/([^/]+))?(?:\/|$)/.exec(req.path);
    const turn = req.get('x-studio-turn');
    const browse = req.path === '/api/admin/database' && ['GET', 'HEAD'].includes(req.method);
    if (!session && !turn && !browse) return true;
    const owner = await this.auth.ownerId(req.get('x-studio-session'));
    req.chatOwnerId = owner;
    const targets = new Set<string>();
    if (session?.[1]) targets.add(session[1]);
    if (turn) {
      check(/^[1-9]\d{0,18}:[1-9]\d{0,18}$/.test(turn), 400);
      targets.add(turn.split(':')[0]);
    }
    for (const target of targets) {
      check(await this.repository.owns(owner, id(target)), 404, 'Session not found');
    }
    return true;
  }
}
