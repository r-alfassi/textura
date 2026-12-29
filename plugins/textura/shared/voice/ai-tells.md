# AI tells: antipatterns

The brand-agnostic layer. Where the brand voice (from the brand server) says
how the business sounds, this file catalogues the generic patterns that make copy read as
machine-generated. Not banned words: tendencies to notice and correct.

**Precedence.** Where a rule in the brand voice is firmer than the generic
guidance here, the brand rule wins. This file never loosens it.

## Language

The content is written in Hebrew. This catalogue is in English and describes
patterns, not words to search for. Look for the Hebrew form of each pattern:
the Hebrew hedge, the Hebrew empty intensifier, the Hebrew template opener.
The examples below are English illustrations of the pattern only, not brand
copy.

Patterns that show up when a model writes Hebrew (a starting list, to be
checked against the brand's published examples):

- **Translated syntax.** Hebrew that reads like an English sentence carried
  over word by word: English word order, "זה" as an empty subject, long noun
  chains, and calques such as "לקחת החלטה" or "לעשות הבדל".
- **Formal register drift.** Bookish words in a warm, family voice: "אשר",
  "על מנת", "הינו", "בנוסף לכך", "יתרה מזאת".
- **Stock Hebrew filler.** "חשוב לציין", "ראוי לציין", "בעצם", "למעשה", "מסע",
  "לצלול לעולם של", "חוויה בלתי נשכחת", "פנינה", "קסם".
- **"לא רק X, אלא גם Y"** as a reflex, the Hebrew form of negative
  parallelism below.

## The one principle

AI copy reads generic because the model optimises for the statistically likely
phrasing and for safety: it hedges to avoid being wrong and fills gaps with
vague language. Almost every tell below is a symptom of that. The fix is
therefore not word-swapping; it is **specificity, commitment, and structural
variation**:

- name the actual item, year, place, person or object instead of gesturing
  at feelings;
- make the claim and stand behind it instead of hedging;
- vary sentence length and structure instead of settling into one rhythm.

## Caveat

These are signals, not proof. Any fixed word list goes stale. Skilled writers
use the rule of three and "not X but Y" on purpose. And the goal is genuinely
good copy, not gaming a detector: **never fabricate** a date, a name, a
number, a quote, a memory or a story the material didn't give you
just to sound human. Subtract filler and sharpen real claims; don't invent.

## Catalogue

### Vocabulary

- **Frequency markers:** delve, leverage, harness, foster, robust, seamless,
  elevate, unlock, navigate, tapestry, realm, landscape, testament, beacon,
  cornerstone, embark, pivotal, intricate, nuanced, multifaceted, journey.
- **Empty intensifiers:** iconic, timeless, magical, breathtaking, unique,
  one-of-a-kind, unforgettable. They sound warm and carry no information.
- **Copula avoidance:** "serves as," "stands as," "acts as," "boasts,"
  "features," "offers," "represents," "marks" in place of plain *is* / *has*.
  "This launch serves as a turning point for the team" → "On [date] we
  shipped [feature] to [who]." (Fill the brackets only from the material.)

### Phrasing

- **Generic openers:** "In a world that moves so fast," "We all know the
  feeling," "There's something special about a good morning coffee." If the first sentence would
  fit any other account like this one, cut it.
- **Generic closers:** "The future is bright," "Stay tuned for more," or a
  final line that just restates the post. End on one concrete
  sentence or a real call to action that came from the material.
- **Hedging and filler:** "It's important to note that," "it's worth
  mentioning," "may have been," "in order to," "as well as."
- **Vague attribution:** "experts say," "many customers tell us," "it is
  said that," with no name or source.
- **Unowned significance:** "a moment that changed everything" or "a real
  milestone" without saying who it mattered to or what changed.
- **Undue significance:** "a game-changer," "an industry-defining release"
  attached to an ordinary update.
- **Template phrases:** "Whether you're a seasoned pro or just getting
  started, this one's for you." Works unchanged for any post, which is the
  problem.
- **Present-participle pile-ups:** "empowering our community while
  celebrating our roots and inspiring what comes next." Three clauses stacked
  to simulate depth.

### Rhythm and structure

- **Relentless rule of three:** every list and sentence in triads, no twos,
  fours, or standalone points. The consistency is the tell, not the device.
- **"Not just X, it's Y" / negative parallelism:** "It's not just a product,
  it's a lifestyle." Reads insightful, costs nothing, and AI reaches for it
  constantly.
- **Em-dash overuse:** the model reaches for the dash to dodge a decision
  about punctuation. Prefer a period, a comma, or a rewrite. (No brand rule on
  dashes yet; if the brand voice sets one, it wins.)
- **Uniform sentences:** same length, same shape, same opener. Human rhythm is
  lumpy: a long sentence, then three words.
- **Signposting and recaps:** "Let's take a look," "As we can see," a closing
  summary of what the caption just said.
- **Over-formatting:** emoji as structure, a line break after every phrase,
  hashtags inside sentences.

### Chatbot artifacts

"I hope this helps," "Great question," "Here's a caption for you," cut-off
disclaimers, "as an AI." Never survive into published copy.

## Before / after

Illustrations of the pattern in English, not brand copy. Brackets stand for
facts that must come from the material; never fill them by guessing.

| Tell | Before | After |
| --- | --- | --- |
| Vague feeling | "A timeless moment you'll never forget." | "[Who], [where], [when]. [One concrete detail from the material.]" |
| Hedge | "This may be one of our most popular workshops." | State the fact plainly if the material has it; otherwise cut the line. |
| Copula dodge | "This mug serves as the perfect gift for any occasion." | Say plainly what it is: size, material, price, as the product listing gives them. |
| Empty intensifier | "An iconic, magical evening." | Say what happened, or what is in the frame. |
| Generic opener | "Big things are coming, so stay with us." | Open on the thing itself: the product, the person, the moment. |
| Triad reflex | "Simple, powerful, and beautiful." | Pick the one that is true and show it. |

How strict to be varies by format: each spec in a skill's `formats/` sets its
own tolerance for fragments and short lines. The brand's firm rules never
relax.

---

Background and sources: `docs/research/ai-tells.md` in the repository
(maintainers only, not shipped with the plugin).
