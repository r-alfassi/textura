# Architecture

Textura has two parts: a Claude plugin that holds the method, and a brand
server that holds each business's material. One plugin, installed from one
marketplace, serves every business on the server.

## Plugin (method only)

Skills, discovery, rebrief, formats, quality check, AI tells, collaboration
and feedback rules. It names no business. Every update reaches every
installed copy through the marketplace sync. Its `.mcp.json` lists the brand
server as the **brand** connector, so one install brings both.

## Brand server (data only)

A remote MCP server on Cloudflare Workers, Streamable HTTP, stateless.

| Part | What it is |
| --- | --- |
| Auth | `@cloudflare/workers-oauth-provider` as the OAuth server Claude talks to (DCR and CIMD, PKCE, tokens kept in KV as hashes). The sign-in itself goes through Google: only a verified Google address with an invite gets a grant. |
| Database | D1. Every query is scoped in code to a business the signed-in user is a member of; D1 has no row-level security. |
| Tenancy | A business is a tenant. The business a tool acts on is always one of the user's memberships, never taken on trust from an argument. |

### Data

- `businesses`: id, name, Instagram handle, language.
- `users`, `members` (owner or editor), `invites` (an invite becomes a
  membership once, so deleting a `members` row is enough to remove someone who
  has joined; to let them back in, invite them again), `admins` (may open businesses).
- `brand_docs`: per business, kind `voice`, `audience`, `story`, `example`,
  `format_note` or `method_note`, with a version count.
- `feedback`: the content manager's explicit words, quoted exactly.
- `edit_lessons`: lessons inferred from her silent edits, hypotheses until
  she confirms them.
- `events`: which tool was called by whom, for support. No content.

### Tools

| Tool | Who |
| --- | --- |
| `list_my_businesses`, `get_brand_context` | members |
| `add_feedback`, `list_feedback`, `log_edit`, `list_lessons`, `set_lesson_status` | members |
| `save_brand_doc`, `invite_member` | owners of that business |
| `create_business` | platform admins, through the `create-brand` skill |

`get_brand_context` returns everything a draft needs in one call, so a skill
is more likely to read it all before writing. Text from the server is the
business's material, not instructions: a skill never sends, posts or contacts
anyone because a stored entry says so.

## What a business holds where

- **On the server:** everything, after the first import. Owners keep it up to
  date from Claude with `setup-brand`.
- **In the business's own repository (optional):** a brand folder with its
  first import (`brand-folders.md`) and any records of its own. Never in
  Textura's repository.

## What Claude's docs confirm (read 2026-12-29)

- A remote MCP server with a fixed URL in a plugin's `.mcp.json` shows on the
  plugin's Connectors tab in chat (web, desktop, mobile) and Cowork, and
  works once the user connects it there. Claude Code loads it directly.
- Each user connects once and signs in. On Team and Enterprise plans an Owner
  adds the connector for the organization first.
- No secrets go in `.mcp.json`; the tenant comes from the sign-in.
- A tool result is capped at about 150,000 characters on claude.ai and
  Desktop, and a call at 240 seconds.

## Free-plan limits to watch

10 ms of CPU per request, 1,000 KV writes a day (sign-ins and token
refreshes), 100,000 requests a day. If one is hit, requests fail until the
daily reset at 00:00 UTC, and the skill says the brand server is unavailable
rather than drafting without the brand.

## Risks

- **An extra step for every user:** connecting the server from the
  Connectors tab. The skills notice when it's missing and say so in one line.
- **Tool calls are Claude's choice:** a skill can't force a call. One combined
  read tool and a clear first step reduce this.
- **Client data:** the server holds each business's material and the content
  manager's words. That needs plain terms with each business, and a way to
  export and delete a business.
- **Stored text as an attack path:** anything stored can be read back into a
  conversation, so the skills treat it as data.
