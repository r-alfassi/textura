# Brand folders

A brand folder holds one business's first import of material for the brand
server. It lives in that business's own repository, not in Textura's.
`server/scripts/build-seed.mjs` turns it into SQL that creates the business
and its documents:

```
cd server
npm run seed -- <path to the brand folder> > seed/<id>.sql
npx wrangler d1 execute brand-server --remote --file seed/<id>.sql
```

The import only adds what is missing. Once a business is on the server, the
server is the source of truth: changes made there (from Claude, with the
`setup-brand` skill) are not overwritten by running the import again. A
business can also start with no folder at all, opened from Claude.

```
tenant.json        id, name, instagram, language
voice.md           kind "voice", slug "main"
audience/*.md      kind "audience", one file per kind of reader
brand/*.md         kind "story", the brand's own documents, as written
examples/*.md      kind "example", one published post per file
formats/*.md       kind "format_note", file name = format (feed-post, carousel, reel, story)
method/*.md        kind "method_note": what discovery always asks, credit format, checks
```

`README.md` files are notes for maintainers and are not imported. A file's
title is its first `# ` heading, or its file name.
