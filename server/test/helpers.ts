import { expect, vi } from 'vitest';
import { env } from 'cloudflare:workers';
import type { Env } from '../src/env';

export const testEnv = env as unknown as Env;

export async function seedBusiness(id: string, name: string) {
  await testEnv.DB.prepare(`INSERT OR IGNORE INTO businesses (id, name) VALUES (?1, ?2)`).bind(id, name).run();
}

export async function seedMember(userId: string, email: string, businessId: string, role: 'owner' | 'editor' = 'editor') {
  await testEnv.DB.batch([
    testEnv.DB.prepare(`INSERT OR IGNORE INTO users (id, email) VALUES (?1, ?2)`).bind(userId, email),
    testEnv.DB.prepare(`INSERT OR IGNORE INTO members (user_id, business_id, role) VALUES (?1, ?2, ?3)`).bind(userId, businessId, role),
  ]);
}

/** Keep the cookies a response sets, and return the Cookie header for the next request. */
export function cookiesFrom(res: Response, jar: Map<string, string>) {
  for (const c of res.headers.getSetCookie()) {
    const [pair] = c.split(';');
    const i = pair.indexOf('=');
    const value = pair.slice(i + 1);
    if (value === '') jar.delete(pair.slice(0, i));
    else jar.set(pair.slice(0, i), value);
  }
  return [...jar].map(([k, v]) => `${k}=${v}`).join('; ');
}

/** Answer Google's token and userinfo calls as this account; pass every other fetch through. */
export function mockGoogle(user: { sub: string; email: string; email_verified: boolean }) {
  const real = globalThis.fetch;
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    if (url === 'https://oauth2.googleapis.com/token') {
      const body = new URLSearchParams(String(init?.body));
      expect(body.get('code')).toBe('google-code');
      expect(body.get('code_verifier')).toBeTruthy();
      return Response.json({ access_token: 'google-access' });
    }
    if (url === 'https://openidconnect.googleapis.com/v1/userinfo') return Response.json({ ...user, name: 'Test' });
    return real(input as never, init);
  });
}
