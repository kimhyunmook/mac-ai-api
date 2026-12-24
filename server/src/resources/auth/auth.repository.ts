import { Injectable } from '@nestjs/common';
import { DatabaseService } from '../../core/database/database.service';

@Injectable()
export class AuthRepository {
  constructor(private readonly db: DatabaseService) {}
  owner() {
    return this.db.orm.local_owner.findUnique({ where: { id: 1 } });
  }
  issue(digest: string, expires_at: Date, owner?: { username: string; password_hash: string }) {
    return this.db.orm.$transaction(async (tx) => {
      if (owner) await tx.local_owner.create({ data: owner });
      await tx.login_sessions.deleteMany({
        where: { expires_at: { lte: new Date() } },
      });
      await tx.login_sessions.create({ data: { digest, expires_at } });
    });
  }
  owns(owner_id: number, id: bigint) {
    return this.db.orm.chat_sessions.findFirst({ where: { id, owner_id }, select: { id: true } });
  }
  session(digest: string) {
    return this.db.orm.login_sessions.findFirst({
      where: { digest, expires_at: { gt: new Date() } },
      select: { owner_id: true, owner: { select: { username: true } } },
    });
  }
  revoke(digest: string) {
    return this.db.orm.login_sessions.deleteMany({ where: { digest } });
  }
}
