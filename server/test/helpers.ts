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
