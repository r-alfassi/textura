# Changelog

All notable changes to the Textura plugin and its brand server. Versions
follow semver and match `version` in `plugins/textura/.claude-plugin/plugin.json`.

## Brand server · viewer design pass (unreleased)

- The web view is now called Textura and speaks to brand owners in plain
  words: "What Textura knows about you", "Writing rules", "Channel formats",
  "Readers", "Your notes to Textura" and "What Textura learned from your
  edits", with one line under each kind saying how Textura uses it.
- Each document card shows its title, a one-line preview and "Updated
  29 Dec 2026". Source and version moved into a collapsed "Where this came
  from" at the end of the card; slugs and ids are no longer shown. A leading
  heading that repeats the title, and a leading "Source:" line, are dropped.
- The Voice card opens by default. A top strip counts the documents per kind
  and names the kinds not added yet; empty kinds share one muted line, and
  the Scores placeholder is hidden until scores have data.
- The brand header and list use chips ("Writes in Hebrew", "Owner") and
  document counts. Notes read "Noted 29 Dec 2026 · For all writing"; notes
  and lessons show a status only when not in use.
- New look: type scale, warm accent, card contrast, a 68-character reading
  width, styled quotes and tables, a Hebrew-capable font stack and dark mode.
- Accessibility: heading levels never skip, brand content carries its own
  lang, list items get dir="auto", a sticky "On this page" nav and a skip
  link.
- Error and sign-in pages say what happened and what to do next.

## Brand server · Markdown in the web view (unreleased)

- The read-only web view at `/app` now shows brand documents with their
  Markdown formatting: headings, lists, bold, italic, quotes, tables, code
  and https links. Text is escaped before any formatting, so raw HTML in a
  document still shows as text.

## Brand server · read-only web view (unreleased)

- New read-only web view at `/app`: sign in with the same Google account and
  see only the brands you are a member of. Each brand page shows its brand
  documents grouped by kind (slug, source, versions, last update and text),
  its feedback and its lessons from edits, plus an empty Scores section kept
  for a later scoring feature.
- Only GET routes; nothing can be edited from the web. A brand you are not a
  member of returns 404.
- Sign-in reuses the Google client and its existing `/callback` redirect URI.
  The web session is its own HttpOnly, Secure, SameSite=Lax cookie with a
  12-hour expiry, separate from MCP tokens, and `/app/sign-out` ends it.
- Pages escape every stored value, show Hebrew right to left, and are sent
  with a strict Content-Security-Policy, nosniff and no-store.

## 0.9.1 · 2026-12-29

- `write-content` takes patterns from the brand voice and examples, never a
  signature phrase or an example line word for word.
- Creative liberty within the voice is welcome, but every image, aside or
  line the writer invents is named beside the piece as its own. The quality
  check's voice item checks both.
- `setup-brand` writes voice rules as patterns; a quoted source line is
  evidence for a rule, not a line to reuse.

## 0.9.0 · 2026-12-29

- `create-post` is now `write-content`, since it covers every content type.
  References in `setup-brand`, `create-brand`, the README and the Hebrew
  install guide follow.
- The operator's own text leads: `write-content` keeps their phrasing and
  meaning, fixes only spelling and grammar, and offers any other change as a
  suggestion beside the original. Asked to play with the wording, it offers
  two or three alternatives. The quality check gains an item for this.
- AI tells are flagged, never blocking: in text the operator brought or chose,
  the check points at a pattern in one line and the operator decides; a
  pattern they keep again and again is offered as a brand rule. Blocking is
  only for the brand's yes/no checks and hard floors (invented facts, a broken
  credit, a missing required part, a platform limit).
- The brand voice wins over the AI-tells file in both directions. The rule now
  lives in the quality check, and `ai-tells.md` holds only patterns: its
  precedence note, the line saying content is written in Hebrew, the em-dash
  aside and the per-format tolerance note moved out. Hebrew patterns apply
  when the brand writes in Hebrew.
- New pattern under generic closers: a tacked-on engagement question on every
  post.
- `setup-brand`: the voice holds only how the business writes and doesn't
  write; who it is goes in the story, and readers change content and stress,
  never the voice. Private details about other people, health and money stay
  out of brand documents.
- The "brand voice is still being set up" line is said only when the voice
  itself is missing, not when method notes, format notes or feedback are
  still empty.
- A check-only request (a finished piece the operator wants checked) skips
  discovery and the rebrief and goes straight to the quality check.

## 0.8.1 · 2026-12-29

- The skill for opening a business is now called `create-brand` (it was
  `open-business` in 0.8.0). `setup-brand` hands off to it under the new name.

## 0.8.0 · 2026-12-29

- New skill `open-business`: a platform admin opens a business from Claude
  (name, language, owner's Google address, optional Instagram handle, and an
  id it proposes), reads the details back before opening it, and then hands
  off to `setup-brand`. Anyone else is told that only an admin can open one.
  `setup-brand` no longer opens businesses itself.
- `list_my_businesses` says whether the account is a platform admin.
- When an account belongs to several businesses, the server's answer names
  them, and `create-post` asks once which one, by name, and keeps it for the
  conversation.

## 0.7.0 · 2026-12-29

- Textura is described as a content machine for many platforms and formats,
  with Instagram as the first platform.
- New platform layer: `shared/platforms/`, one folder per platform.
  `README.md` says what a platform and a format spec hold, the route each
  format defines (opening questions, stages, what the skill returns), the
  yes-or-no checklist at the end of each format file, and how a brand
  changes a default.
- The four Instagram formats (feed post, carousel, reel, story) moved from
  `skills/create-post/formats/` to `shared/platforms/instagram/`, next to a
  new `platform.md`. They are still placeholders until the platform research
  is refreshed.
- `create-post` loads the platform file and then the format file, follows the
  format's route and runs its checklist again at the end.
- The core no longer carries one business's examples: the reel series and
  carousel pairs left the format files, and the examples in `ai-tells.md`,
  `collaboration.md`, discovery, intake and rebrief are neutral.
- No server change.

## 0.6.0 · 2026-12-29

- The brand server's address is now `https://brand-server.textura.workers.dev`,
  and it deploys from this repository.
  Every user connects the brand connector again once.

- Textura is its own repository, separate from any business. It continues the
  content machine first built for one business (up to 0.5.0), with that
  business's material moved out to its own repository and to the brand
  server.
- The plugin is now `textura` in the marketplace `textura`. `create-post`
  reads the business's name, language and rules from the brand server, and no
  file in the plugin names a business.
- New skill `setup-brand`: open a business (platform admins), fill in its
  sources, examples, voice, readers, method notes and format notes (owners),
  and invite people.
- Brand server: a new kind of material, **method notes**, for what one
  business always asks in discovery, its credit format and its checks;
  `create-post`'s discovery, intake and quality check apply them. New tools
  `create_business` (platform admins only) and `invite_member` (owners). The
  brand context now names the business's id and language. Migration
  `0002_method_notes_and_admins.sql`.
- The seed script takes any brand folder (`docs/brand-folders.md`) and reads a
  `method/` folder as method notes.
