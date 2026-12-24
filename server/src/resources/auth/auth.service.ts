import { Injectable } from '@nestjs/common';
import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { check } from '../../common/check';
import { AuthRepository } from './auth.repository';
import { CredentialsDto } from './dto/auth.dto';

const digest = (token: string) => createHash('sha256').update(token).digest('hex');
function derive(password: string, salt: string) {
  return new Promise<Buffer>((resolve, reject) =>
    scrypt(password, salt, 64, { N: 131072, r: 8, p: 1, maxmem: 192 * 1024 * 1024 }, (err, key) =>
      err ? reject(err) : resolve(key),
    ),
  );
}

@Injectable()
export class AuthService {
  private attempts: number[] = [];
  private busy = false;
  constructor(private readonly repo: AuthRepository) {}

  async status() {
    return { setup: !(await this.repo.owner()) };
  }
  async authenticate({ username, password }: CredentialsDto, setup: boolean) {
    this.attempts = this.attempts.filter((t) => t > Date.now() - 60000);
    check(!this.busy && this.attempts.length < 5, 429, 'Try again later');
    this.busy = true;
    try {
      const owner = await this.repo.owner();
      check(setup === !owner, 409, 'Account state changed');
      this.attempts.push(Date.now());
      const [salt, stored] = owner ? owner.password_hash.split(':') : [randomBytes(16).toString('hex')];
      const key = await derive(password, salt);
      if (owner)
        check(
          timingSafeEqual(key, Buffer.from(stored, 'hex')) && owner.username === username,
          401,
          'Invalid credentials',
        );
      const token = randomBytes(32).toString('hex');
      const expiresAt = new Date(Date.now() + 12 * 3600000);
      await this.repo.issue(
        digest(token),
        expiresAt,
        owner ? undefined : { username, password_hash: salt + ':' + key.toString('hex') },
      );
      this.attempts = [];
      return { token, expiresAt };
    } finally {
      this.busy = false;
    }
  }
  async ownerId(token?: string) {
    check(token && /^[a-f0-9]{64}$/.test(token), 401, 'Login required');
    return (await this.validSession(token)).owner_id;
  }
  async verify(token: string) {
    return (await this.validSession(token)).owner;
  }
  private async validSession(token: string) {
    const session = await this.repo.session(digest(token));
    check(session, 401, 'Session expired');
    return session;
  }
  async logout(token: string) {
    await this.repo.revoke(digest(token));
    return { ok: true };
  }
}
