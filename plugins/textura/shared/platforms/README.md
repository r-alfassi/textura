# Platforms

Textura writes for many platforms and content types. Each platform is a
folder here, and each format on it is a file. Instagram is the first; more
platforms and content types (LinkedIn, X, Threads, newsletters, blog posts,
web copy) are added the same way.

```
platforms/
  <platform>/
    platform.md      what is true of every format on this platform
    <format>.md      one file per format
```

## What a platform file holds

Register, account types, hard limits (lengths, sizes), link and hashtag
rules, and how the platform shows the hook. Nothing about any one business.

## What a format file holds

- **Spec:** anatomy, length, what the piece contains, and how strict the AI
  tells pass is for this format.
- **Route:** how the writing skill works through this format. The opening
  questions it adds to discovery, its stages (for example hook, then body,
  then caption for a post; outline, then long draft for a newsletter), and
  what the skill returns.
- **Checklist:** a short yes-or-no list at the end of the file. The skill
  reads it before drafting and again at the final check. What code can
  check, like character counts, is checked in code.

The writing skill detects the platform and format, loads the platform file
and then the format file, and runs the format's route inside the shared
method (discovery, rebrief, quality check).

## How a brand changes it

A file here is the default for every business. A business changes it only
through its own material on the brand server: format notes, method notes and
the content manager's feedback. The more specific layer wins, and the
business beats the default, with two floors nothing overrides: no invented
fact, credit, quote or link, and the platform's hard limits. A business can
be stricter than a default, never looser.

## Rules for these files

- English, and nothing about any one business.
- No number, limit or platform behaviour without research behind it. Until
  the research is in, a file stays a placeholder that names what it will
  hold.
