# Changelog

All notable changes to the Textura plugin and its brand server. Versions
follow semver and match `version` in `plugins/textura/.claude-plugin/plugin.json`.

## Brand server · removed members stay out (unreleased)

- An invite works once. Someone removed from a business used to get back in
  at their next sign-in, because their old invite was applied again. Now
  they need a new invite.

## Brand server · viewer design pass (unreleased)

- The web view is called Textura (header and page titles) and keeps the
  calm, neutral light look of the first version: no dark mode, plain quote
  bars and links.
- Neutral labels that read the same for an owner or an editor: "Brand
  documents", "Notes" and "Lessons", with the kinds Voice, Readers, Story,
  Examples, Writing rules and Channel formats under bare headings. Kinds
  with no documents share one muted "Not added yet" line; Scores stay
  hidden until they have data.
- Every document card starts closed and its summary holds only the title.
  Source, version and the updated date sit in a collapsed "Where this came
  from" at the end of the card; slugs and ids are no longer shown.
- A leading heading that repeats the title and a leading "Source:" paragraph
  are no longer repeated in the body, and nothing in them is lost: the
  source's first sentence goes into "Where this came from", and its other
  sentences (caveats and instructions such as "Paragraph breaks are a best
  guess.") stay visible as one quiet line at the top of the card.
- The header shows the role as plain text, and Instagram when set; one plain
  "On this page" line links to the sections that have content. The brand
  list shows each brand's role and document count, without ids.
- Notes read "Noted 29 Dec 2026 · For all writing" and lessons "Seen in 3
  drafts"; both show a status only when not in use, and say plainly when
  there are none yet.
- Accessibility: heading levels never skip (document headings start at h5),
  a skip link, dir="auto" on every list item, and lang set only on text that
  is clearly Hebrew or English.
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

## 0.9.3 · 2026-12-29

- A business's language can be left empty, for a business that writes in
  more than one language. The brand context then says the language is not
  set, and `write-content` asks which language a piece is in before the
  first draft. `create-brand` offers this when the business wants to be
  asked each time.

## 0.9.2 · 2026-12-29

Fixes from a check of the instructions against Compass's writing standards.

- The plugin and the brand server's tool texts call the person they work with
  "the operator", with "they", instead of "she" or "the content manager".
- The quality check's format item says what to do when the format file is
  still a placeholder: check what the operator asked for and the known hard
  limits, and say the format has no checklist yet.
- The quality check's voice item is a test: at least one pattern the voice
  describes, nothing it says to avoid, and it reads like the published
  examples. It no longer asks for "warmth", which not every voice has.
- Discovery keeps the rule on asking who a piece is for and its one
  exception in the same place.
- Check only and quick pass are told apart by what the operator asks for:
  check, fix or get ready, against write, improve or rework.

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
