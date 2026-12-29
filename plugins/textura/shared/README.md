# Shared method

Method that every skill in this plugin uses. Skills reference these files by
a path relative to their own `SKILL.md`, for example
`../../shared/frameworks/collaboration.md`. This follows the layout of
Anthropic's Small Business plugin, which keeps a `shared/` folder at the
plugin root.

| Folder | Language | What it holds |
| --- | --- | --- |
| `voice/` | English | `ai-tells.md`: generic machine-writing antipatterns, with Hebrew notes |
| `platforms/` | English | One folder per platform (Instagram first), with `platform.md` and one file per format. `README.md` says what a spec holds, its route and checklist, and how a brand changes it |
| `frameworks/` | English | `collaboration.md`: how every skill works with the operator. `feedback.md`: how their feedback and edits are saved on the brand server |

No business's own material lives in the plugin. Voice, readers, brand story,
examples, method notes and feedback come from the brand server (`server/` in the
repository), per business, through the plugin's **brand** connector.
