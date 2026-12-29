# Changelog

All notable changes to the Textura plugin and its brand server. Versions
follow semver and match `version` in `plugins/textura/.claude-plugin/plugin.json`.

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
