import type { Format } from './env';

export class AccessError extends Error {}

export interface Membership {
  id: string;
  name: string;
  role: 'owner' | 'editor';
}

export interface GoogleUser {
  sub: string;
  email: string;
  name?: string;
}

/**
 * Record the user, turn their unused invites into memberships, and return their memberships.
 * An invite works once: a used one must not bring back a member who was removed since.
 */
export async function signIn(db: D1Database, user: GoogleUser): Promise<Membership[]> {
  await db.batch([
    db
      .prepare(
        `INSERT INTO users (id, email, name, last_seen_at) VALUES (?1, ?2, ?3, datetime('now'))
         ON CONFLICT(id) DO UPDATE SET email = excluded.email, name = excluded.name, last_seen_at = datetime('now')`
      )
      .bind(user.sub, user.email, user.name ?? null),
    db
      .prepare(
        `INSERT OR IGNORE INTO members (user_id, business_id, role)
         SELECT ?1, business_id, role FROM invites WHERE email = ?2 COLLATE NOCASE AND accepted_at IS NULL`
      )
      .bind(user.sub, user.email),
    db
      .prepare(
        `UPDATE invites SET accepted_at = datetime('now') WHERE email = ?1 COLLATE NOCASE AND accepted_at IS NULL`
      )
      .bind(user.email),
  ]);
  return memberships(db, user.sub);
}

export async function memberships(db: D1Database, userId: string): Promise<Membership[]> {
  const { results } = await db
    .prepare(
      `SELECT b.id, b.name, m.role FROM members m JOIN businesses b ON b.id = m.business_id
       WHERE m.user_id = ?1 ORDER BY b.name`
    )
    .bind(userId)
    .all<Membership>();
  return results;
}

/**
 * The business a tool call acts on. Always one the user is a member of: the one
 * they named, or their only one.
 */
export async function resolveBusiness(db: D1Database, userId: string, requested?: string): Promise<Membership> {
  const mine = await memberships(db, userId);
  if (mine.length === 0) throw new AccessError('This account is not a member of any business.');
  if (requested) {
    const match = mine.find((b) => b.id === requested);
    if (!match) throw new AccessError(`This account has no access to "${requested}".`);
    return match;
  }
  if (mine.length > 1) {
    throw new AccessError(
      `This account belongs to several businesses. Ask the person once which one this is for, then pass "business" as one of: ${mine
        .map((b) => `${b.id} (${b.name})`)
        .join(', ')}.`
    );
  }
  return mine[0];
}

export async function logEvent(db: D1Database, userId: string, businessId: string | null, tool: string) {
  await db.prepare(`INSERT INTO events (business_id, user_id, tool) VALUES (?1, ?2, ?3)`).bind(businessId, userId, tool).run();
}

export interface BrandDoc {
  kind: string;
  slug: string;
  title: string;
  body: string;
  version: number;
  updated_at: string;
}

export interface FeedbackRow {
  id: number;
  quote: string;
  kind: string;
  about: string;
  applies_to: string;
  status: string;
  replaced_by: number | null;
  created_at: string;
}

export interface LessonRow {
  id: number;
  draft_ref: string;
  lesson: string;
  status: string;
  times_seen: number;
  created_at: string;
}

function appliesTo(row: { applies_to: string }, format?: Format) {
  if (!format) return true;
  const list = row.applies_to.split(',').map((s) => s.trim());
  return list.includes('all') || list.includes(format);
}

export async function brandContext(db: D1Database, businessId: string, format?: Format) {
  const [business, docs, feedback, lessons] = await Promise.all([
    db.prepare(`SELECT id, name, instagram, language FROM businesses WHERE id = ?1`).bind(businessId).first<{
      id: string;
      name: string;
      instagram: string | null;
      language: string;
    }>(),
    db
      .prepare(
        `SELECT kind, slug, title, body, version, updated_at FROM brand_docs WHERE business_id = ?1 ORDER BY kind, slug`
      )
      .bind(businessId)
      .all<BrandDoc>(),
    db
      .prepare(
        `SELECT id, quote, kind, about, applies_to, status, replaced_by, created_at FROM feedback
         WHERE business_id = ?1 AND status = 'active' ORDER BY created_at DESC, id DESC`
      )
      .bind(businessId)
      .all<FeedbackRow>(),
    db
      .prepare(
        `SELECT id, draft_ref, lesson, status, times_seen, created_at FROM edit_lessons
         WHERE business_id = ?1 AND status = 'confirmed' ORDER BY updated_at DESC`
      )
      .bind(businessId)
      .all<LessonRow>(),
  ]);
  const formatNotes = docs.results.filter((d) => d.kind !== 'format_note' || !format || d.slug === format);
  return {
    business,
    docs: formatNotes,
    feedback: feedback.results.filter((f) => appliesTo(f, format)),
    lessons: lessons.results,
  };
}

export async function addFeedback(
  db: D1Database,
  businessId: string,
  authorId: string,
  entry: { quote: string; kind: string; about: string; applies_to: string[]; replaces?: number }
): Promise<number> {
  if (entry.replaces !== undefined) {
    const old = await db
      .prepare(`SELECT id FROM feedback WHERE id = ?1 AND business_id = ?2 AND status = 'active'`)
      .bind(entry.replaces, businessId)
      .first();
    if (!old) throw new AccessError(`No active feedback entry ${entry.replaces} in this business.`);
  }
  const applies = entry.applies_to.length ? entry.applies_to.join(',') : 'all';
  const inserted = await db
    .prepare(
      `INSERT INTO feedback (business_id, author_id, quote, kind, about, applies_to) VALUES (?1, ?2, ?3, ?4, ?5, ?6) RETURNING id`
    )
    .bind(businessId, authorId, entry.quote, entry.kind, entry.about, applies)
    .first<{ id: number }>();
  const id = inserted!.id;
  if (entry.replaces !== undefined) {
    await db
      .prepare(`UPDATE feedback SET status = 'replaced', replaced_by = ?1 WHERE id = ?2 AND business_id = ?3`)
      .bind(id, entry.replaces, businessId)
      .run();
  }
  return id;
}

export async function listFeedback(db: D1Database, businessId: string, includeReplaced: boolean) {
  const { results } = await db
    .prepare(
      `SELECT id, quote, kind, about, applies_to, status, replaced_by, created_at FROM feedback
       WHERE business_id = ?1 ${includeReplaced ? '' : `AND status = 'active'`} ORDER BY created_at DESC, id DESC`
    )
    .bind(businessId)
    .all<FeedbackRow>();
  return results;
}

export async function logEdit(
  db: D1Database,
  businessId: string,
  authorId: string,
  entry: { draft_ref: string; before: string; after: string; lesson: string; repeat_of?: number }
): Promise<{ id: number; times_seen: number }> {
  if (entry.repeat_of !== undefined) {
    const row = await db
      .prepare(
        `UPDATE edit_lessons SET times_seen = times_seen + 1, updated_at = datetime('now')
         WHERE id = ?1 AND business_id = ?2 RETURNING id, times_seen`
      )
      .bind(entry.repeat_of, businessId)
      .first<{ id: number; times_seen: number }>();
    if (!row) throw new AccessError(`No edit lesson ${entry.repeat_of} in this business.`);
    return row;
  }
  const row = await db
    .prepare(
      `INSERT INTO edit_lessons (business_id, author_id, draft_ref, before_text, after_text, lesson)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6) RETURNING id, times_seen`
    )
    .bind(businessId, authorId, entry.draft_ref, entry.before, entry.after, entry.lesson)
    .first<{ id: number; times_seen: number }>();
  return row!;
}

export async function listLessons(db: D1Database, businessId: string) {
  const { results } = await db
    .prepare(
      `SELECT id, draft_ref, lesson, status, times_seen, created_at FROM edit_lessons
       WHERE business_id = ?1 AND status != 'rejected' ORDER BY updated_at DESC`
    )
    .bind(businessId)
    .all<LessonRow>();
  return results;
}

export async function setLessonStatus(db: D1Database, businessId: string, id: number, status: 'confirmed' | 'rejected') {
  const row = await db
    .prepare(
      `UPDATE edit_lessons SET status = ?1, updated_at = datetime('now') WHERE id = ?2 AND business_id = ?3 RETURNING id`
    )
    .bind(status, id, businessId)
    .first();
  if (!row) throw new AccessError(`No edit lesson ${id} in this business.`);
}

export async function saveBrandDoc(
  db: D1Database,
  businessId: string,
  userId: string,
  doc: { kind: string; slug: string; title: string; body: string; source?: string }
): Promise<number> {
  const row = await db
    .prepare(
      `INSERT INTO brand_docs (business_id, kind, slug, title, body, source, updated_by)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)
       ON CONFLICT(business_id, kind, slug) DO UPDATE SET
         title = excluded.title, body = excluded.body, source = excluded.source,
         updated_by = excluded.updated_by, version = brand_docs.version + 1, updated_at = datetime('now')
       RETURNING version`
    )
    .bind(businessId, doc.kind, doc.slug, doc.title, doc.body, doc.source ?? null, userId)
    .first<{ version: number }>();
  return row!.version;
}

export async function isAdmin(db: D1Database, email: string): Promise<boolean> {
  return !!(await db.prepare(`SELECT 1 FROM admins WHERE email = ?1 COLLATE NOCASE`).bind(email).first());
}

/** Open a new business and invite its first owner. Fails if the id is taken. */
export async function createBusiness(
  db: D1Database,
  b: { id: string; name: string; instagram?: string; language: string; owner_email: string }
) {
  const exists = await db.prepare(`SELECT 1 FROM businesses WHERE id = ?1`).bind(b.id).first();
  if (exists) throw new AccessError(`A business with the id "${b.id}" already exists.`);
  await db.batch([
    db
      .prepare(`INSERT INTO businesses (id, name, instagram, language) VALUES (?1, ?2, ?3, ?4)`)
      .bind(b.id, b.name, b.instagram ?? null, b.language),
    db
      .prepare(`INSERT OR IGNORE INTO invites (email, business_id, role) VALUES (?1, ?2, 'owner')`)
      .bind(b.owner_email, b.id),
  ]);
}

/**
 * Invite a Google address to a business. If that account already signed in, it becomes a member now
 * and the invite counts as used; otherwise the invite waits, unused, for its next sign-in.
 */
export async function invite(db: D1Database, businessId: string, email: string, role: 'owner' | 'editor') {
  await db.batch([
    db
      .prepare(
        `INSERT INTO invites (email, business_id, role, accepted_at)
         VALUES (?1, ?2, ?3, (SELECT datetime('now') FROM users WHERE email = ?1 COLLATE NOCASE))
         ON CONFLICT(email, business_id) DO UPDATE SET role = excluded.role, accepted_at = excluded.accepted_at`
      )
      .bind(email, businessId, role),
    db
      .prepare(
        `INSERT INTO members (user_id, business_id, role) SELECT id, ?2, ?3 FROM users WHERE email = ?1 COLLATE NOCASE
         ON CONFLICT(user_id, business_id) DO UPDATE SET role = excluded.role`
      )
      .bind(email, businessId, role),
  ]);
}

// ---- Read-only queries for the web view (src/web.ts). Nothing here writes. ----

export interface WebDoc {
  kind: string;
  slug: string;
  title: string;
  source: string | null;
  body: string;
  version: number;
  updated_at: string;
}

export interface WebLesson extends LessonRow {
  before_text: string;
  after_text: string;
  updated_at: string;
}

/** Everything the web view shows for one business. The caller has already checked membership. */
export async function webBrand(db: D1Database, businessId: string) {
  const [business, docs, feedback, lessons] = await db.batch<unknown>([
    db.prepare(`SELECT id, name, instagram, language FROM businesses WHERE id = ?1`).bind(businessId),
    db
      .prepare(
        `SELECT kind, slug, title, source, body, version, updated_at FROM brand_docs WHERE business_id = ?1 ORDER BY kind, slug`
      )
      .bind(businessId),
    db
      .prepare(
        `SELECT id, quote, kind, about, applies_to, status, replaced_by, created_at FROM feedback
         WHERE business_id = ?1 ORDER BY created_at DESC, id DESC`
      )
      .bind(businessId),
    db
      .prepare(
        `SELECT id, draft_ref, before_text, after_text, lesson, status, times_seen, created_at, updated_at FROM edit_lessons
         WHERE business_id = ?1 ORDER BY updated_at DESC, id DESC`
      )
      .bind(businessId),
  ]);
  return {
    business: (business.results[0] ?? null) as { id: string; name: string; instagram: string | null; language: string } | null,
    docs: docs.results as WebDoc[],
    feedback: feedback.results as FeedbackRow[],
    lessons: lessons.results as WebLesson[],
  };
}

/** How many brand documents each of a person's brands has, for the web view's brand list. */
export async function docCounts(db: D1Database, userId: string): Promise<Record<string, number>> {
  const { results } = await db
    .prepare(
      `SELECT d.business_id AS id, COUNT(*) AS n FROM brand_docs d
       JOIN members m ON m.business_id = d.business_id AND m.user_id = ?1
       GROUP BY d.business_id`
    )
    .bind(userId)
    .all<{ id: string; n: number }>();
  return Object.fromEntries(results.map((r) => [r.id, r.n]));
}
