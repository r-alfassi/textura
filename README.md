# Textura

A content machine for many platforms and content types, shipped as a Claude
plugin, with a brand
server that holds each business's own material. Textura itself belongs to no
business: the same plugin serves every business connected to the server.

## Two parts

- **The plugin** (`plugins/textura/`): the method only. Skills, discovery,
  rebrief, platform and format specs, quality check, AI tells, collaboration
  and feedback rules. No business's own material. Instagram is the first
  platform; LinkedIn, X, Threads and longer content types (newsletters, blog
  posts, web copy) are planned the same way.
- **The brand server** (`server/`): a remote MCP server on Cloudflare Workers
  (D1 and KV, free plan) that holds, per business, its name and language, its
  voice, readers, brand story, published examples, format and method notes,
  the content manager's feedback in her words, and lessons from her edits.
  Users sign in with Google; only invited addresses get in, and each sees only
  the businesses they were invited to. The plugin's `.mcp.json` points at it
  as the **brand** connector. Operations (Hebrew): `server/README.md`.
  Design: `docs/architecture.md`.

## Businesses

A business is a tenant on the server. Its first import of material lives in
its own repository, in a brand folder (`docs/brand-folders.md`), never in
this one. After the import the server is the source of truth, and owners keep
the material up to date from Claude with the `setup-brand` skill.

To add a business: a platform admin opens it from Claude (`open-business`,
which calls `create_business` and invites the first owner). The owner then
fills in the material and invites editors. While the Google sign-in app is in
testing mode, every new address also has to be added as a test user in Google
Cloud.

## Language rule

- **English:** every file that instructs the machine: skills, modules,
  manifests, the server code, this README, the CHANGELOG. English keeps the
  machine's behaviour more reliable.
- **The business's language:** its own material (brand story, published posts)
  and the content manager's feedback, kept as written. These are source
  material, never instructions. The content is written in the language the
  business's record names.
- Guides for people, like the install guide and the server operations notes,
  are in Hebrew for now.

## Layout

```
.claude-plugin/marketplace.json        marketplace "textura"
plugins/textura/
  .claude-plugin/plugin.json           plugin manifest, holds the version
  .mcp.json                            the brand server, as the "brand" connector
  shared/                              method every skill uses
    voice/      (EN)                   ai-tells: generic antipatterns
    frameworks/ (EN)                   collaboration, feedback
    platforms/  (EN)                   one folder per platform: platform.md + one file per format
      instagram/                       feed post, carousel, reel, story
  skills/create-post/                  write a piece: discovery, rebrief, platform route, check
  skills/open-business/                open a business and invite its owner (platform admins)
  skills/setup-brand/                  fill in a business's material, invite people
server/                                brand server (Cloudflare Workers, D1, KV)
docs/install-he.md                     install and update guide (Hebrew)
docs/architecture.md                   how the parts fit
docs/brand-folders.md                  layout of a business's first import
docs/research/                         background and sources (not shipped)
EDITORIAL-LOG.md                       changes to the method and why
CHANGELOG.md
```

Method shared by every skill lives once, in `plugins/textura/shared/`, and
every skill references it by a path relative to its own `SKILL.md`, such as
`../../shared/frameworks/collaboration.md`. Files that only one skill uses
stay in that skill's folder.

## Two logs

- **`EDITORIAL-LOG.md`** (not shipped): changes to the method itself, what a
  run showed and what changed in the plugin.
- **On the brand server, per business:** the content manager's feedback in
  her own words, and lessons inferred from her silent edits, which stay
  hypotheses until she confirms them. Rules:
  `plugins/textura/shared/frameworks/feedback.md`.

## Releasing an update

1. Change the files.
2. Bump `version` in `plugins/textura/.claude-plugin/plugin.json` (semver:
   patch for wording fixes, minor for new modules or formats, major for a
   changed flow). Without a version bump, installed copies do not update.
3. Add an entry to `CHANGELOG.md`.
4. Run `claude plugin validate .` from the repository root, and `npm test`
   in `server/` when the server changed.
5. Commit and push to `main`. A push to `main` also deploys the server through
   Cloudflare Workers Builds. A new file in `server/migrations/` has to be
   applied to the remote database separately.

## Install

The repository is public, so anyone can add the marketplace without a GitHub
account: in Claude, Customize, Plugins, Add marketplace, `r-alfassi/textura`.
The full steps for a content manager, in Hebrew, are in `docs/install-he.md`.
Installing gives the method only. Signing in to the brand server still needs
a Google address that a business's owner invited and, while the Google
sign-in app is in testing mode, that the platform admin added as a test user.

### Maintainers, Claude Code

```
/plugin marketplace add r-alfassi/textura
/plugin install textura@textura
```

For local testing without installing: `claude --plugin-dir plugins/textura`.
