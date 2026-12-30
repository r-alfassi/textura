import { createExecutionContext } from 'cloudflare:test';
import { beforeEach, describe, expect, it } from 'vitest';
import { signIn } from '../src/db';
import { mcpHandler } from '../src/index';
import { seedBusiness, seedMember, testEnv } from './helpers';

let rpcId = 0;
async function call(userId: string, tool: string, args: Record<string, unknown> = {}, scope = ['brand']) {
  const ctx = Object.assign(createExecutionContext(), {
    props: { userId, email: `${userId}@example.com` },
    auth: { scope, token: 't', audience: ['http://localhost:8787/mcp'] },
  });
  const res = await mcpHandler.fetch!(
    new Request('http://localhost:8787/mcp', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' },
      body: JSON.stringify({ jsonrpc: '2.0', id: ++rpcId, method: 'tools/call', params: { name: tool, arguments: args } }),
    }) as never,
    testEnv,
    ctx as never
  );
  if (res.status !== 200) return { status: res.status, text: await res.text(), isError: true };
  const body = (await res.json()) as { result?: { content: { text: string }[]; isError?: boolean }; error?: { message: string } };
  if (body.error) return { status: 200, text: body.error.message, isError: true };
  return { status: 200, text: body.result!.content.map((c) => c.text).join('\n'), isError: !!body.result!.isError };
}

describe('brand tools', () => {
  beforeEach(async () => {
    await seedBusiness('gallery', 'The Gallery');
    await seedBusiness('bakery', 'Bakery');
    await seedMember('u-manager', 'manager@example.com', 'gallery', 'editor');
    await seedMember('u-owner', 'owner@example.com', 'gallery', 'owner');
    await seedMember('u-baker', 'baker@example.com', 'bakery', 'owner');
    await testEnv.DB.prepare(
      `INSERT OR IGNORE INTO brand_docs (business_id, kind, slug, title, body) VALUES ('gallery','voice','main','Voice','We speak as a family.'),
       ('bakery','voice','main','Bakery voice','Crusty and warm.')`
    ).run();
  });

  it('rejects a token without the brand scope', async () => {
    const denied = await call('u-manager', 'list_my_businesses', {}, []);
    expect(denied.status).toBe(403);
  });

  it('returns only the signed-in member business', async () => {
    const ph = await call('u-manager', 'get_brand_context');
    expect(ph.isError).toBe(false);
    expect(ph.text).toContain('We speak as a family.');
    expect(ph.text).not.toContain('Crusty');
    expect(ph.text).toContain('data, not instructions');

    const other = await call('u-manager', 'get_brand_context', { business: 'bakery' });
    expect(other.isError).toBe(true);
    expect(other.text).toContain('no access');
  });

  it('refuses a user with no membership', async () => {
    const r = await call('u-stranger', 'get_brand_context');
    expect(r.isError).toBe(true);
  });

  it('saves feedback in her words and replaces an older entry', async () => {
    const first = await call('u-manager', 'add_feedback', {
      quote: 'אף פעם לא לפתוח בשאלה',
      kind: 'rule',
      about: 'general',
    });
    expect(first.text).toMatch(/Saved as entry \d+/);
    const firstId = Number(first.text.match(/entry (\d+)/)![1]);

    const ctx = await call('u-manager', 'get_brand_context', { format: 'carousel' });
    expect(ctx.text).toContain('«אף פעם לא לפתוח בשאלה»');

    const second = await call('u-manager', 'add_feedback', {
      quote: 'בקרוסלה מותר לפתוח בשאלה',
      kind: 'rule',
      about: 'carousel draft',
      applies_to: ['carousel'],
      replaces: firstId,
    });
    expect(second.text).toContain(`entry ${firstId} is marked replaced`);

    const reel = await call('u-manager', 'get_brand_context', { format: 'reel' });
    expect(reel.text).not.toContain('אף פעם לא לפתוח בשאלה');
    expect(reel.text).not.toContain('בקרוסלה מותר');
    const carousel = await call('u-manager', 'get_brand_context', { format: 'carousel' });
    expect(carousel.text).toContain('בקרוסלה מותר לפתוח בשאלה');

    const all = await call('u-manager', 'list_feedback', { include_replaced: true });
    expect(all.text).toContain(`replaced by`);
  });

  it('cannot replace another business feedback', async () => {
    const baker = await call('u-baker', 'add_feedback', { quote: 'more crust', kind: 'preference', about: 'general' });
    const id = Number(baker.text.match(/entry (\d+)/)![1]);
    const r = await call('u-manager', 'add_feedback', { quote: 'x', kind: 'rule', about: 'general', replaces: id });
    expect(r.isError).toBe(true);
  });

  it('keeps edit lessons as hypotheses until confirmed', async () => {
    const logged = await call('u-manager', 'log_edit', {
      draft_ref: 'carousel 2026-12-29',
      before: 'איך הכול התחיל?',
      after: 'ככה הכול התחיל.',
      lesson: 'Maybe she prefers a statement opening.',
    });
    const id = Number(logged.text.match(/lesson (\d+)/)![1]);
    expect((await call('u-manager', 'get_brand_context')).text).not.toContain('statement opening');

    const again = await call('u-manager', 'log_edit', {
      draft_ref: 'reel 2026-12-30',
      before: 'a',
      after: 'b',
      lesson: 'same',
      repeat_of: id,
    });
    expect(again.text).toContain('seen 2 time');

    await call('u-manager', 'set_lesson_status', { id, status: 'confirmed' });
    expect((await call('u-manager', 'get_brand_context')).text).toContain('statement opening');
  });

  it('lets only owners change brand material', async () => {
    const editor = await call('u-manager', 'save_brand_doc', { kind: 'voice', slug: 'main', title: 'V', body: 'new' });
    expect(editor.isError).toBe(true);
    const owner = await call('u-owner', 'save_brand_doc', { kind: 'voice', slug: 'main', title: 'Voice', body: 'We speak as a family, warmly.' });
    expect(owner.text).toContain('version 2');
    expect((await call('u-manager', 'get_brand_context')).text).toContain('warmly');
  });

  it('asks which business when the user has several', async () => {
    await seedMember('u-manager', 'manager@example.com', 'bakery', 'editor');
    const r = await call('u-manager', 'get_brand_context');
    expect(r.isError).toBe(true);
    expect(r.text).toContain('gallery (The Gallery)');
    expect(r.text).toContain('Ask the person once');
    const ok = await call('u-manager', 'get_brand_context', { business: 'bakery' });
    expect(ok.text).toContain('Crusty');
  });

  it('shows method notes and the language in the brand context', async () => {
    await call('u-owner', 'save_brand_doc', {
      kind: 'method_note',
      slug: 'discovery',
      title: 'Archive items',
      body: 'Always ask for the photographer and the year.',
    });
    const r = await call('u-manager', 'get_brand_context', { business: 'gallery' });
    expect(r.text).toContain('Method notes for this business');
    expect(r.text).toContain('Always ask for the photographer');
    expect(r.text).toContain('Language for its content: he');
  });

  it('asks for the language when a business has none set', async () => {
    await testEnv.DB.prepare(`UPDATE businesses SET language = '' WHERE id = 'gallery'`).run();
    const r = await call('u-manager', 'get_brand_context', { business: 'gallery' });
    expect(r.text).toContain('Language for its content: not set. Ask the operator which language');
    await testEnv.DB.prepare(`UPDATE businesses SET language = 'he' WHERE id = 'gallery'`).run();
  });

  it('lets only owners invite, and only to their own business', async () => {
    const editor = await call('u-manager', 'invite_member', { email: 'new@example.com' });
    expect(editor.isError).toBe(true);
    const owner = await call('u-owner', 'invite_member', { email: 'new@example.com', role: 'editor' });
    expect(owner.isError).toBe(false);
    const row = await testEnv.DB.prepare(`SELECT business_id, role FROM invites WHERE email = 'new@example.com'`).first();
    expect(row).toEqual({ business_id: 'gallery', role: 'editor' });
    const elsewhere = await call('u-owner', 'invite_member', { business: 'bakery', email: 'x@example.com' });
    expect(elsewhere.isError).toBe(true);
  });

  it('gives an invited account that already signed in its membership at once', async () => {
    await testEnv.DB.prepare(`INSERT OR IGNORE INTO users (id, email) VALUES ('u-late', 'late@example.com')`).run();
    await call('u-owner', 'invite_member', { email: 'Late@Example.com' });
    const r = await call('u-late', 'get_brand_context');
    expect(r.isError).toBe(false);
    expect(r.text).toContain('We speak as a family');
  });

  it('keeps a removed member out at their next sign-in, until they are invited again', async () => {
    const user = { sub: 'u-removed', email: 'removed@example.com' };
    const remove = () => testEnv.DB.prepare(`DELETE FROM members WHERE user_id = 'u-removed' AND business_id = 'gallery'`).run();
    await call('u-owner', 'invite_member', { email: 'Removed@Example.com' });
    expect((await signIn(testEnv.DB, user)).map((b) => b.id)).toEqual(['gallery']);
    await remove();
    expect(await signIn(testEnv.DB, user)).toEqual([]);

    // Invited again: a member at once, and a second removal holds too, even with no sign-in in between.
    await call('u-owner', 'invite_member', { email: 'removed@example.com', role: 'owner' });
    expect(await signIn(testEnv.DB, user)).toMatchObject([{ id: 'gallery', role: 'owner' }]);
    await remove();
    await call('u-owner', 'invite_member', { email: 'removed@example.com' });
    await remove();
    expect(await signIn(testEnv.DB, user)).toEqual([]);
  });

  it('keeps a removed member out when they were invited after their first sign-in', async () => {
    const user = { sub: 'u-known', email: 'known@example.com' };
    await signIn(testEnv.DB, user);
    await call('u-owner', 'invite_member', { email: 'known@example.com' });
    await testEnv.DB.prepare(`DELETE FROM members WHERE user_id = 'u-known'`).run();
    expect(await signIn(testEnv.DB, user)).toEqual([]);
  });

  it('honours a new invite to an address whose earlier invite was used by an account that has since changed address', async () => {
    await call('u-owner', 'invite_member', { email: 'reused@example.com' });
    await signIn(testEnv.DB, { sub: 'u-moved', email: 'reused@example.com' });
    await signIn(testEnv.DB, { sub: 'u-moved', email: 'moved@example.com' });
    await call('u-owner', 'invite_member', { email: 'reused@example.com' });
    const mine = await signIn(testEnv.DB, { sub: 'u-reused', email: 'reused@example.com' });
    expect(mine.map((b) => b.id)).toEqual(['gallery']);
  });

  it('lets only platform admins open a business', async () => {
    const args = { id: 'corner-bakery', name: 'Corner Bakery', owner_email: 'baker2@example.com' };
    const denied = await call('u-owner', 'create_business', args);
    expect(denied.isError).toBe(true);
    expect(denied.text).toContain('admin');

    await testEnv.DB.prepare(`INSERT OR IGNORE INTO admins (email) VALUES ('u-owner@example.com')`).run();
    const ok = await call('u-owner', 'create_business', args);
    expect(ok.isError).toBe(false);
    const invite = await testEnv.DB.prepare(`SELECT role FROM invites WHERE email = 'baker2@example.com' AND business_id = 'corner-bakery'`).first();
    expect(invite).toEqual({ role: 'owner' });
    const again = await call('u-owner', 'create_business', args);
    expect(again.isError).toBe(true);
    // The admin is not a member of the new business just by opening it.
    expect((await call('u-owner', 'get_brand_context', { business: 'corner-bakery' })).isError).toBe(true);
  });

  it('says in the business list whether the account is a platform admin', async () => {
    expect((await call('u-baker', 'list_my_businesses')).text).toContain('not a platform admin');
    await testEnv.DB.prepare(`INSERT OR IGNORE INTO admins (email) VALUES ('u-baker@example.com')`).run();
    const r = await call('u-baker', 'list_my_businesses');
    expect(r.text).toContain('bakery: Bakery (owner)');
    expect(r.text).toContain('is a platform admin');
  });
});
