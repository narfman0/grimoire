import { describe, it, expect, beforeEach } from 'vitest';
import { setupTestDb, schema } from '$lib/server/__tests__/test-db';
import { makeEvent, expectHttpError } from '$lib/server/__tests__/test-event';
import { hashPassword } from '$lib/server/auth/passwords';
import { resetRateLimitState } from '$lib/server/auth/rate-limit';
import { passwordResetEmail } from '$lib/server/email';
import { POST as login } from '../+server';
import { POST as signup } from '../../signup/+server';
import { eq } from 'drizzle-orm';

const PASSWORD = 'correct-horse-battery-9';

function attempt(username: string, password = PASSWORD, ip = '203.0.113.7') {
  const event = makeEvent({ body: { username, password } });
  event.getClientAddress = () => ip;
  return login(event);
}

describe('POST /api/auth/login', () => {
  let db: ReturnType<typeof setupTestDb>;
  beforeEach(async () => {
    db = setupTestDb();
    resetRateLimitState();
    await db.insert(schema.users).values({
      id: '8a2f0b6e-1c4d-4f2a-9b3e-7d0e2c1b5a48',
      username: 'Dratheous',
      email: 'jason@example.com',
      passwordHash: await hashPassword(PASSWORD),
      createdAt: new Date()
    });
  });

  it('accepts the username in any capitalisation', async () => {
    for (const name of ['Dratheous', 'dratheous', 'DRATHEOUS', '  dratheous ']) {
      const res = await attempt(name);
      expect(res.status, name).toBe(200);
      expect(await res.json()).toMatchObject({ username: 'Dratheous' });
    }
  });

  it('accepts the email address, in any capitalisation', async () => {
    expect((await attempt('Jason@Example.com')).status).toBe(200);
  });

  it('refuses a wrong password or an unknown name the same way', async () => {
    await expectHttpError(attempt('dratheous', 'wrong-password'), 401);
    await expectHttpError(attempt('dratheus'), 401);
    await expectHttpError(attempt('nobody@example.com'), 401);
  });

  it('limits attempts per address, and a successful login starts the count again', async () => {
    // a table of players on one network: logins that work never add up
    for (let i = 0; i < 25; i++) expect((await attempt('dratheous')).status).toBe(200);
    // (failures against a name that does not exist, so no account lock gets in the way)
    for (let i = 0; i < 9; i++) await expectHttpError(attempt('someone-else'), 401);
    expect((await attempt('dratheous')).status).toBe(200);
    for (let i = 0; i < 10; i++) await expectHttpError(attempt('someone-else'), 401);
    await expectHttpError(attempt('dratheous'), 429);
    // someone at another address is not affected
    expect((await attempt('dratheous', PASSWORD, '198.51.100.4')).status).toBe(200);
    // ~40 scrypt hashes: slow when the whole suite runs in parallel
  }, 30_000);

  it('locks the account after ten wrong passwords in a row', async () => {
    for (let i = 0; i < 10; i++) await expectHttpError(attempt('dratheous', 'wrong', `198.51.100.${i}`), 401);
    await expectHttpError(attempt('dratheous', PASSWORD, '192.0.2.1'), 423);
    const [u] = await db.select().from(schema.users).where(eq(schema.users.username, 'Dratheous'));
    expect(u.failedLoginCount).toBe(10);
  });
});

describe('POST /api/auth/signup', () => {
  beforeEach(async () => {
    const db = setupTestDb();
    resetRateLimitState();
    await db.insert(schema.users).values({
      id: '8a2f0b6e-1c4d-4f2a-9b3e-7d0e2c1b5a48',
      username: 'Dratheous',
      email: 'jason@example.com',
      passwordHash: 'salt:hash',
      createdAt: new Date()
    });
  });

  it('refuses a username that differs from an existing one only in case', async () => {
    const res = signup(makeEvent({ body: { username: 'dratheous', email: 'other@example.com', password: PASSWORD } }));
    await expectHttpError(res, 409);
  });
});

describe('the password reset email', () => {
  it('tells the player their username and that the email works too', () => {
    const html = passwordResetEmail('Dratheous', 'https://example.invalid/reset');
    expect(html).toContain('Your username is <strong>Dratheous</strong>');
    expect(html).toContain('log in with this email address');
  });
});
