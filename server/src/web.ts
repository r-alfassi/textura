import { comparable, renderMarkdown, splitSentences, stripLeadingRepeats } from './markdown';
import { docCounts, memberships, signIn, webBrand, type FeedbackRow, type Membership, type WebDoc, type WebLesson } from './db';
import { DOC_KINDS, type Env } from './env';
import { googleAuthorizeUrl, googleUser, newVerifier } from './google';
import { escape } from './pages';

/**
 * A read-only web view of the brands a person is a member of.
 *
 * Sign-in reuses the Google OAuth client and its one redirect URI (/callback):
 * a web sign-in's state starts with "web.", which never occurs in the MCP flow's
 * state (base64url, no dots), so auth.ts hands those callbacks to webCallback().
 *
 * The web session is separate from MCP tokens: a random token in an HttpOnly,
 * Secure, SameSite=Lax cookie, stored hashed in OAUTH_KV with an expiry.
 * Every route here is GET; nothing writes to the database except the existing
 * signIn() step that every Google sign-in runs (user row, invites to memberships).
 */

export const PREFIX = '/app';
const WEB_STATE_PREFIX = 'web.';
const SESSION_COOKIE = '__Host-brand-web-session';
const SIGNIN_COOKIE = '__Host-brand-web-signin';
const SESSION_TTL_SECONDS = 12 * 60 * 60;
const SIGNIN_TTL_SECONDS = 10 * 60;

interface WebSession {
  userId: string;
  email: string;
  expires: number;
}

interface PendingSignIn {
  verifier: string;
  next: string;
}

export const isWebPath = (path: string) => path === PREFIX || path.startsWith(`${PREFIX}/`);
export const isWebState = (state: string | null) => !!state && state.startsWith(WEB_STATE_PREFIX);

// ---------- small helpers ----------

function randomToken(bytes = 32): string {
  const buf = new Uint8Array(bytes);
  crypto.getRandomValues(buf);
  let s = '';
  for (const b of buf) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

function readCookie(request: Request, name: string): string | undefined {
  const header = request.headers.get('Cookie');
  if (!header) return undefined;
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === name) return part.slice(i + 1).trim();
  }
  return undefined;
}

const setCookie = (name: string, value: string, maxAge: number) =>
  `${name}=${value}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAge}`;
const clearCookie = (name: string) => `${name}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0`;

const sessionKey = async (token: string) => `web-session:${await sha256Hex(token)}`;
const signInKey = async (state: string) => `web-signin:${await sha256Hex(state)}`;

/** Only our own paths may be a post-sign-in destination. */
function safeNext(value: string | null): string {
  if (value && /^\/app(\/b\/[A-Za-z0-9._~%-]{1,200})?$/.test(value)) return value;
  return PREFIX;
}

/** Headers every response under /app carries. */
function securityHeaders(nonce?: string): Headers {
  return new Headers({
    'Content-Security-Policy': [
      "default-src 'none'",
      nonce ? `style-src 'nonce-${nonce}'` : "style-src 'none'",
      "img-src 'none'",
      "base-uri 'none'",
      "form-action 'none'",
      "frame-ancestors 'none'",
    ].join('; '),
    'X-Content-Type-Options': 'nosniff',
    'Cache-Control': 'no-store',
    'Referrer-Policy': 'no-referrer',
    'X-Frame-Options': 'DENY',
  });
}

function htmlResponse(render: (nonce: string) => string, status = 200, extra: [string, string][] = []): Response {
  const nonce = randomToken(16);
  const headers = securityHeaders(nonce);
  headers.set('Content-Type', 'text/html; charset=utf-8');
  for (const [k, v] of extra) headers.append(k, v);
  return new Response(render(nonce), { status, headers });
}

function redirect(location: string, extra: [string, string][] = []): Response {
  const headers = securityHeaders();
  headers.set('Location', location);
  for (const [k, v] of extra) headers.append(k, v);
  return new Response(null, { status: 302, headers });
}

// ---------- sessions ----------

async function readSession(request: Request, env: Env): Promise<WebSession | null> {
  const token = readCookie(request, SESSION_COOKIE);
  if (!token) return null;
  const session = await env.OAUTH_KV.get<WebSession>(await sessionKey(token), 'json');
  if (!session || session.expires <= Date.now()) return null;
  return session;
}

async function startSession(env: Env, userId: string, email: string): Promise<string> {
  const token = randomToken();
  const session: WebSession = { userId, email, expires: Date.now() + SESSION_TTL_SECONDS * 1000 };
  await env.OAUTH_KV.put(await sessionKey(token), JSON.stringify(session), { expirationTtl: SESSION_TTL_SECONDS });
  return token;
}

// ---------- sign-in, callback, sign-out ----------

async function beginSignIn(request: Request, env: Env): Promise<Response> {
  const next = safeNext(new URL(request.url).searchParams.get('next'));
  const state = WEB_STATE_PREFIX + randomToken();
  const verifier = newVerifier();
  const pending: PendingSignIn = { verifier, next };
  await env.OAUTH_KV.put(await signInKey(state), JSON.stringify(pending), { expirationTtl: SIGNIN_TTL_SECONDS });
  return redirect(await googleAuthorizeUrl(env, state, verifier), [
    ['Set-Cookie', setCookie(SIGNIN_COOKIE, state, SIGNIN_TTL_SECONDS)],
  ]);
}

/** Google's redirect back to /callback for a web sign-in. */
export async function webCallback(request: Request, env: Env): Promise<Response> {
  const clear: [string, string] = ['Set-Cookie', clearCookie(SIGNIN_COOKIE)];
  try {
    const url = new URL(request.url);
    const state = url.searchParams.get('state') ?? '';
    const bound = readCookie(request, SIGNIN_COOKIE);
    // The state must match the cookie set in this browser when the sign-in began (CSRF).
    if (!bound || (await sha256Hex(bound)) !== (await sha256Hex(state))) {
      return htmlResponse((n) => messagePage(n, "Sign-in didn't finish", SIGN_IN_LOST, SIGN_IN), 400, [clear]);
    }
    const key = await signInKey(state);
    const pending = await env.OAUTH_KV.get<PendingSignIn>(key, 'json');
    if (!pending) {
      return htmlResponse((n) => messagePage(n, "Sign-in didn't finish", SIGN_IN_LOST, SIGN_IN), 400, [clear]);
    }
    await env.OAUTH_KV.delete(key);

    const code = url.searchParams.get('code');
    if (url.searchParams.get('error') || !code) {
      return htmlResponse(
        (n) => messagePage(n, 'Sign-in cancelled', 'Google sign-in was cancelled, so you are not signed in.', { href: `${PREFIX}/sign-in`, label: 'Try again' }),
        400,
        [clear]
      );
    }
    const user = await googleUser(env, code, pending.verifier);
    const mine = await signIn(env.DB, user);
    if (mine.length === 0) {
      return htmlResponse((n) => noAccessPage(n, user.email), 403, [clear]);
    }
    const token = await startSession(env, user.sub, user.email);
    return redirect(safeNext(pending.next), [clear, ['Set-Cookie', setCookie(SESSION_COOKIE, token, SESSION_TTL_SECONDS)]]);
  } catch (error) {
    console.error('web sign-in error', error);
    return htmlResponse(
      (n) => messagePage(n, 'Something went wrong', "Sign-in didn't finish on our side. Please try again in a minute.", SIGN_IN),
      500,
      [clear]
    );
  }
}

async function signOut(request: Request, env: Env): Promise<Response> {
  const token = readCookie(request, SESSION_COOKIE);
  if (token) await env.OAUTH_KV.delete(await sessionKey(token));
  return htmlResponse((n) => messagePage(n, 'Signed out', "You're signed out.", SIGN_IN), 200, [
    ['Set-Cookie', clearCookie(SESSION_COOKIE)],
  ]);
}

// ---------- router ----------

/** Every request under /app. Only GET is served. */
export async function webHandler(request: Request, env: Env): Promise<Response> {
  if (request.method !== 'GET') {
    const headers = securityHeaders();
    headers.set('Allow', 'GET');
    headers.set('Content-Type', 'text/plain; charset=utf-8');
    return new Response('Method not allowed', { status: 405, headers });
  }
  try {
    const url = new URL(request.url);
    const path = url.pathname.length > PREFIX.length ? url.pathname.replace(/\/+$/, '') : url.pathname;

    if (path === `${PREFIX}/sign-in`) return await beginSignIn(request, env);
    if (path === `${PREFIX}/sign-out`) return await signOut(request, env);

    const session = await readSession(request, env);
    if (!session) return redirect(`${PREFIX}/sign-in?next=${encodeURIComponent(safeNext(path))}`);

    // Membership is read fresh on every request, so a removed member loses access at once.
    const mine = await memberships(env.DB, session.userId);

    if (path === PREFIX) {
      const counts = await docCounts(env.DB, session.userId);
      return htmlResponse((n) => brandListPage(n, session.email, mine, counts));
    }

    const brandMatch = path.match(/^\/app\/b\/([^/]+)$/);
    if (brandMatch) {
      let id: string;
      try {
        id = decodeURIComponent(brandMatch[1]);
      } catch {
        return notFound(session.email);
      }
      const membership = mine.find((m) => m.id === id);
      // Not a member and no such brand look the same: 404, with no hint the brand exists.
      if (!membership) return notFound(session.email);
      const data = await webBrand(env.DB, membership.id);
      if (!data.business) return notFound(session.email);
      return htmlResponse((n) => brandPage(n, session.email, membership, data));
    }

    // Route-ready spot for scoring: a later /app/b/<id>/scores page goes here,
    // behind the same membership check as the brand page. No data model yet.
    // TODO: the scores view (see scoresSection below).

    return notFound(session.email);
  } catch (error) {
    console.error('web view error', error);
    return htmlResponse(
      (n) => messagePage(n, 'Something went wrong', "This page didn't load. Please try again in a minute.", YOUR_BRANDS),
      500
    );
  }
}

const notFound = (email: string) =>
  htmlResponse(
    (n) => messagePage(n, 'Page not found', "We couldn't find that page, or you don't have access to it.", YOUR_BRANDS, email),
    404
  );

const SIGN_IN_LOST = 'Your sign-in timed out or opened in another browser.';

// ---------- HTML ----------

// TODO: offer a Hebrew interface (lang="he" dir="rtl" on the shell, translated
// labels) that can follow the brand's language. Brand content already carries
// its own dir (and lang where it is clearly one language); only the
// interface's own words are English for now.

// Light theme only, in the calm neutral look of the first web view.
const CSS = `
  :root { color-scheme: light; }
  * { box-sizing: border-box; }
  body { font-family: system-ui, -apple-system, "Segoe UI", "Noto Sans Hebrew", "Arial Hebrew", sans-serif; margin: 0; line-height: 1.6; color: #1d1d1f; background: #fafafa; }
  a { color: #0060df; }
  :focus-visible { outline: 2px solid #0060df; outline-offset: 2px; }
  .skip { position: absolute; inset-inline-start: .75rem; inset-block-start: -3rem; background: #fff; padding: .4rem .7rem; border: 1px solid #e5e5ea; border-radius: .4rem; }
  .skip:focus { inset-block-start: .5rem; }
  header { display: flex; flex-wrap: wrap; gap: .5rem 1rem; align-items: baseline; justify-content: space-between; padding: .75rem 1.25rem; background: #fff; border-block-end: 1px solid #e5e5ea; }
  header .home { font-weight: 600; color: inherit; text-decoration: none; }
  main { max-width: 46rem; margin: 0 auto; padding: 1.25rem; }
  h1 { font-size: 1.5rem; margin: .5rem 0 .5rem; }
  h2 { font-size: 1.2rem; margin: 2rem 0 .75rem; padding-block-end: .25rem; border-block-end: 1px solid #e5e5ea; }
  h3 { font-size: 1.05rem; margin: 1.5rem 0 .5rem; }
  .muted { color: #6e6e73; font-size: .9rem; }
  .back { margin: 0; }
  .card { background: #fff; border: 1px solid #e5e5ea; border-radius: .6rem; padding: .75rem 1rem; margin: .6rem 0; }
  .card > summary { cursor: pointer; }
  .card > summary h4 { display: inline; font-size: 1rem; margin: 0; }
  .card[open] > summary { margin-block-end: .5rem; }
  .caveat { color: #6e6e73; font-size: .9rem; margin: .25rem 0 .5rem; }
  .prov, .pair { margin-block-start: .75rem; font-size: .85rem; color: #6e6e73; }
  .prov > summary, .pair > summary { cursor: pointer; }
  .prov p { margin: .25rem 0 0; overflow-wrap: anywhere; }
  .meta { color: #6e6e73; font-size: .85rem; margin: .25rem 0 0; }
  .meta span + span::before { content: " · "; }
  .text { overflow-wrap: anywhere; }
  .text p, .text li { margin: .4rem 0; }
  .text p.plain { white-space: pre-wrap; }
  .text h5, .text h6 { margin: 1.1rem 0 .4rem; line-height: 1.3; font-size: .95rem; }
  .text ul, .text ol { padding-inline-start: 1.4rem; margin: .4rem 0; }
  .text blockquote { white-space: normal; margin: .5rem 0; }
  .text hr { border: 0; border-block-start: 1px solid #e5e5ea; margin: 1rem 0; }
  .text pre { background: #f2f2f7; padding: .6rem .8rem; border-radius: .4rem; overflow-x: auto; }
  .text .table { overflow-x: auto; }
  .text table { border-collapse: collapse; margin: .5rem 0; font-size: .92rem; }
  .text th, .text td { border: 1px solid #e5e5ea; padding: .3rem .5rem; text-align: start; vertical-align: top; }
  .text th { background: #f2f2f7; }
  blockquote { margin: 0; padding-inline-start: .75rem; border-inline-start: 3px solid #c7c7cc; white-space: pre-wrap; overflow-wrap: anywhere; }
  .lesson { margin: 0; font-weight: 600; }
  .label { color: #6e6e73; font-size: .85rem; margin: .5rem 0 0; }
  ul.brands { list-style: none; padding: 0; }
  ul.brands h2 { font-size: 1.05rem; margin: 0; padding: 0; border: 0; }
  nav.toc { display: flex; flex-wrap: wrap; gap: .25rem 1rem; font-size: .95rem; margin: .75rem 0 0; }
  .placeholder { border: 1px dashed #c7c7cc; border-radius: .6rem; padding: .75rem 1rem; color: #6e6e73; }
  code { font-size: .85em; }
`;

function shell(nonce: string, title: string, body: string, email?: string): string {
  const who = email
    ? `<span class="muted">Signed in as <span dir="ltr">${escape(email)}</span> · <a href="${PREFIX}/sign-out">Sign out</a></span>`
    : '';
  return `<!doctype html>
<html lang="en" dir="ltr">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="referrer" content="no-referrer">
<title>${escape(title)} · Textura</title>
<style nonce="${nonce}">${CSS}</style>
<body>
<a class="skip" href="#main">Skip to main content</a>
<header><a class="home" href="${PREFIX}">Textura</a>${who}</header>
<main id="main">
${body}
</main>
</body>
</html>`;
}

interface NextStep {
  href: string;
  label: string;
}

const SIGN_IN: NextStep = { href: `${PREFIX}/sign-in`, label: 'Sign in' };
const YOUR_BRANDS: NextStep = { href: PREFIX, label: 'Go to your brands' };

function messagePage(nonce: string, title: string, message: string, next?: NextStep, email?: string): string {
  const link = next ? `<p><a href="${escape(next.href)}">${escape(next.label)}</a></p>` : '';
  return shell(nonce, title, `<h1>${escape(title)}</h1>\n<p>${escape(message)}</p>\n${link}`, email);
}

function noAccessPage(nonce: string, email: string): string {
  return shell(
    nonce,
    'No access yet',
    `<h1>This Google account has no access yet</h1>
<p>You signed in as <strong dir="ltr">${escape(email)}</strong>.</p>
<p>Ask the brand's owner to invite this email address in Textura. Then sign in again.</p>
<p><a href="${PREFIX}/sign-in">Sign in with another account</a></p>`
  );
}

const brandHref = (id: string) => `${PREFIX}/b/${escape(encodeURIComponent(id))}`;

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** A stored timestamp as "29 Dec 2026". Anything that is not a date shows as nothing. */
export function formatDay(timestamp: string | null | undefined): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(timestamp ?? '');
  if (!m || Number(m[2]) < 1 || Number(m[2]) > 12) return '';
  return `${Number(m[3])} ${MONTHS[Number(m[2]) - 1]} ${m[1]}`;
}

/** Plain text as paragraphs, each with its own direction, so Hebrew reads right to left. */
function paragraphs(text: string): string {
  const parts = text.split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean);
  return parts.map((p) => `<p dir="auto" class="plain">${escape(p)}</p>`).join('\n');
}


const ROLE_NAMES: Record<string, string> = { owner: 'Owner', editor: 'Editor' };
const roleName = (role: string) => ROLE_NAMES[role] ?? '';

/**
 * The language of a piece of brand content, for its lang attribute: 'he' or
 * 'en' only when the text is clearly in one script (over 80% of its letters
 * Hebrew, or over 80% Latin). Mixed text, like "הצלמניה | The PhotoHouse",
 * and text with no letters get no lang; dir="auto" still sets its direction.
 */
export function contentLang(text: string): string {
  const hebrew = (text.match(/[\u05D0-\u05EA]/g) ?? []).length;
  const latin = (text.match(/[A-Za-z]/g) ?? []).length;
  const letters = hebrew + latin;
  if (letters === 0) return '';
  if (hebrew / letters > 0.8) return 'he';
  if (latin / letters > 0.8) return 'en';
  return '';
}

const langAttr = (text: string) => {
  const lang = contentLang(text);
  return lang ? ` lang="${lang}"` : '';
};

export function brandListPage(nonce: string, email: string, mine: Membership[], docCounts: Record<string, number> = {}): string {
  const count = (id: string) => {
    const n = docCounts[id] ?? 0;
    return n === 0 ? 'No documents yet' : n === 1 ? '1 document' : `${n} documents`;
  };
  const list = mine.length
    ? `<ul class="brands">${mine
        .map((b) => {
          const role = roleName(b.role);
          return `<li class="card"><h2 dir="auto"${langAttr(b.name)}><a href="${brandHref(b.id)}">${escape(b.name)}</a></h2>
<p class="meta">${role ? `<span>${role}</span>` : ''}<span>${count(b.id)}</span></p></li>`;
        })
        .join('\n')}</ul>`
    : `<p>This account isn't on any brand yet. Ask the brand's owner to invite this email address in Textura.</p>`;
  return shell(nonce, 'Your brands', `<h1>Your brands</h1>\n${list}`, email);
}

const KIND_LABELS: Record<string, string> = {
  voice: 'Voice',
  audience: 'Readers',
  story: 'Story',
  example: 'Examples',
  format_note: 'Channel formats',
  method_note: 'Writing rules',
};

const kindLabel = (kind: string) => {
  if (KIND_LABELS[kind]) return KIND_LABELS[kind];
  const words = kind.replace(/[_-]+/g, ' ').trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
};

/** The known kinds in a fixed order, then any other kind present, alphabetically. */
export function groupDocs(docs: WebDoc[]): [string, WebDoc[]][] {
  const known = DOC_KINDS as readonly string[];
  const others = [...new Set(docs.map((d) => d.kind))].filter((k) => !known.includes(k)).sort();
  return [...known, ...others].map((kind) => [kind, docs.filter((d) => d.kind === kind)]);
}

/** A sentence that only says what a document was built from belongs with its origin. */
const ORIGIN_SENTENCE = /^(built|copied|taken|adapted|compiled) from\b|^based on\b/i;

/**
 * A source split in two: where it came from (its first sentence, and any
 * "Built from ..." sentence), which folds away, and everything else (caveats
 * and instructions such as "Paragraph breaks are a best guess."), which stays
 * visible.
 */
export function splitSource(source: string | null | undefined): { origin: string[]; notes: string[] } {
  const sentences = splitSentences(source ?? '');
  const origin = sentences.filter((s, i) => i === 0 || ORIGIN_SENTENCE.test(s));
  return { origin, notes: sentences.filter((s) => !origin.includes(s)) };
}

function docCard(d: WebDoc): string {
  const { body, source: sourceInBody } = stripLeadingRepeats(d.body, d.title);
  const stored = splitSource(d.source);
  const inBody = splitSource(sourceInBody);
  // Nothing from the body's own Source paragraph is dropped: its origin joins
  // the fold unless the stored source already says it, and its other sentences
  // stay visible with the stored source's caveats.
  const storedText = comparable(d.source ?? '');
  const bodyOrigin = inBody.origin.filter((s) => !storedText.includes(comparable(s))).join(' ');
  const seen = new Set(stored.notes.map(comparable));
  const notes = [...stored.notes, ...inBody.notes.filter((s) => !seen.has(comparable(s)))].join(' ');
  const updated = formatDay(d.updated_at);
  const sourceLine = (label: string, text: string) =>
    text ? `<p>${label}: <span dir="auto"${langAttr(text)}>${escape(text)}</span></p>` : '';

  const provLines = [
    sourceLine('Source', stored.origin.join(' ')),
    sourceLine(stored.origin.length ? 'In the document' : 'Source', bodyOrigin),
    d.version > 1 ? `<p>Version ${escape(String(d.version))}</p>` : '',
    updated ? `<p>Updated ${updated}</p>` : '',
  ].join('');
  const prov = provLines ? `\n<details class="prov"><summary>Where this came from</summary>${provLines}</details>` : '';
  const caveat = notes ? `\n<p class="caveat" dir="auto"${langAttr(notes)}>${escape(notes)}</p>` : '';
  return `<details class="card">
<summary dir="auto"><h4${langAttr(d.title)}>${escape(d.title)}</h4></summary>${caveat}
<div class="text"${langAttr(body)}>${renderMarkdown(body)}</div>${prov}
</details>`;
}

const appliesToLabel = (value: string) => {
  const list = value.split(',').map((s) => s.trim()).filter(Boolean);
  if (list.length === 0 || list.includes('all')) return 'For all writing';
  return `For ${list.join(', ')}`;
};

function feedbackCard(f: FeedbackRow): string {
  const status = f.status === 'active' ? '' : f.status === 'replaced' ? 'Replaced by a newer note' : 'No longer used';
  const noted = formatDay(f.created_at);
  return `<div class="card">
<blockquote dir="auto"${langAttr(f.quote)}>${escape(f.quote)}</blockquote>
<p class="meta">${noted ? `<span>Noted ${noted}</span>` : ''}<span>${escape(appliesToLabel(f.applies_to))}</span>${
    status ? `<span>${status}</span>` : ''
  }</p>
<p class="meta">About: <span dir="auto"${langAttr(f.about)}>${escape(f.about)}</span></p>
</div>`;
}

const LESSON_STATUS: Record<string, string> = { hypothesis: 'Not confirmed yet', rejected: 'No longer used' };

function lessonCard(l: WebLesson): string {
  const status = l.status === 'confirmed' ? '' : LESSON_STATUS[l.status] ?? 'No longer used';
  const seen = l.times_seen === 1 ? 'Seen in 1 draft' : `Seen in ${escape(String(l.times_seen))} drafts`;
  const updated = formatDay(l.updated_at);
  return `<div class="card">
<p class="lesson" dir="auto"${langAttr(l.lesson)}>${escape(l.lesson)}</p>
<p class="meta"><span>${seen}</span>${updated ? `<span>Last ${updated}</span>` : ''}${status ? `<span>${status}</span>` : ''}</p>
<p class="meta">Draft: <span dir="auto"${langAttr(l.draft_ref)}>${escape(l.draft_ref)}</span></p>
<details class="pair"><summary>Before and after</summary>
<p class="label">Before</p><div class="text"${langAttr(l.before_text)}>${paragraphs(l.before_text)}</div>
<p class="label">After</p><div class="text"${langAttr(l.after_text)}>${paragraphs(l.after_text)}</div>
</details>
</div>`;
}

/**
 * Placeholder for the scoring feature. Not rendered for now: an empty section
 * tells a reader nothing. Bring it back (and its "On this page" link) once
 * scores have a data model.
 * TODO: scores as their own view at /app/b/<id>/scores (drafts, dates, a score
 * per criterion linked to the writing rule it tests).
 */
export function scoresSection(): string {
  return `<section id="scores">
<h2>Scores</h2>
<div class="placeholder"><p>Scores are not available yet.</p></div>
</section>`;
}

export function brandPage(
  nonce: string,
  email: string,
  membership: Membership,
  data: Awaited<ReturnType<typeof webBrand>>
): string {
  const b = data.business!;
  const groups = groupDocs(data.docs);
  const filled = groups.filter(([, docs]) => docs.length > 0);
  const empty = groups.filter(([kind, docs]) => docs.length === 0 && (DOC_KINDS as readonly string[]).includes(kind));

  const sections = filled
    .map(
      ([kind, docs]) => `<section class="kind" data-kind="${escape(kind)}">
<h3>${escape(kindLabel(kind))}</h3>
${docs.map(docCard).join('\n')}
</section>`
    )
    .join('\n');
  const notAdded = empty.length
    ? `\n<p class="muted not-added">Not added yet: ${escape(empty.map(([kind]) => kindLabel(kind)).join(', '))}</p>`
    : '';
  const docsBody = filled.length ? sections : '<p class="muted">No documents yet.</p>';

  const feedback = data.feedback.length
    ? data.feedback.map(feedbackCard).join('\n')
    : '<p class="muted">No notes yet. Feedback on drafts shows up here.</p>';
  const lessons = data.lessons.length
    ? data.lessons.map(lessonCard).join('\n')
    : '<p class="muted">No lessons yet. They come from edits to drafts.</p>';

  const role = roleName(membership.role);
  const meta = [
    role ? `<span>Role: ${role}</span>` : '',
    b.instagram ? `<span>Instagram <span dir="ltr">${escape(b.instagram)}</span></span>` : '',
  ].join('');

  // One plain line of links to the sections that have something in them.
  const links = [
    filled.length ? '<a href="#docs">Brand documents</a>' : '',
    data.feedback.length ? '<a href="#feedback">Notes</a>' : '',
    data.lessons.length ? '<a href="#lessons">Lessons</a>' : '',
  ].filter(Boolean);
  const nav = links.length > 1 ? `\n<nav class="toc" aria-label="On this page">${links.join('')}</nav>` : '';

  return shell(
    nonce,
    b.name,
    `<p class="back"><a href="${PREFIX}">All brands</a></p>
<h1 dir="auto"${langAttr(b.name)}>${escape(b.name)}</h1>${meta ? `\n<p class="meta">${meta}</p>` : ''}${nav}
<section id="docs">
<h2>Brand documents</h2>
${docsBody}${notAdded}
</section>
<section id="feedback">
<h2>Notes</h2>
${feedback}
</section>
<section id="lessons">
<h2>Lessons</h2>
${lessons}
</section>`,
    email
  );
}
