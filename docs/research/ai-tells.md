# Research: AI tells

Background research on machine-writing tells. It shaped `plugins/textura/shared/voice/ai-tells.md`. The Hebrew-specific patterns in that file are a starting list, not yet researched here.


## The phenomenon

Text from a language model reads "generic" for a structural reason: the model
predicts the most statistically likely next token, and it's tuned to avoid
being wrong. Those two pressures produce the same output every time — safe,
average phrasing, and hedging in place of a claim. When the model is missing an
input (a real number, a specific audience, a defined voice) it fills the gap
with something vague rather than risk being specific and wrong.

So the tells aren't a vocabulary problem you can fix with a find-and-replace.
They're symptoms. The corrections that actually work are: **get specific**
(names, numbers, mechanisms, examples), **commit** to the claim instead of
hedging, and **vary the structure** (sentence length, paragraph shape) instead
of settling into one rhythm.

## What the evidence says

- **Vocabulary markers drift.** "Delve," "tapestry," "leverage" spiked in
  published text after ChatGPT's release and then faded through 2025 as models
  and prompts changed. Any fixed word list goes stale. Detectors that rely on
  vocabulary alone are weak; the durable signals are structural.
- **Structure is the stronger tell.** Relentless rule-of-three (every list and
  sentence in triads, no twos or fours anywhere), the "it's not X, it's Y"
  frame, uniform sentence length, and section-summary sentences all read as
  mechanical. The consistency is the giveaway, not any single instance — skilled
  human writers use these devices deliberately and sparingly.
- **Em-dashes.** AI output averages 3–5 per 500 words; human writers average
  under one. The dash is a flexible substitute for deciding how to punctuate,
  and overuse creates a "gasping" choppy rhythm. A brand's own guide can go further
  than this frequency signal and ban the dash outright; that rule belongs in
  the brand's voice, not in the method.
- **Hedging and filler.** "It's important to note," "can potentially,"
  double-hedges — the model padding to average length and avoiding commitment.
- **Detectors are unreliable as proof.** Independent audits found false-positive
  rates above 60% on non-native English writers. These patterns corroborate;
  they don't convict. The goal is good copy, not a passing detector score.
- **Never fabricate to "sound human."** Adding a fake first-person anecdote, an
  invented statistic, or manufactured stakes trades one detectable register for
  another and is worse than the original.

## How it shaped the operational file

`voice/ai-tells.md` is a catalogue plus a before/after table plus channel
sensitivity — but it opens with the principle (specificity, commitment,
variation) so the model treats it as judgement, not a banned-word list. It
carries a hard rule against fabricating specifics. Channel sensitivity is
built in because the rules genuinely differ: an H1 fragment is fine, an email
hedge is not.

## Sources

- [Wikipedia: Signs of AI writing](https://en.wikipedia.org/wiki/Wikipedia:Signs_of_AI_writing) — the most thorough catalogue; categories for vocabulary, structure, tone, formatting.
- [Contently — How to Edit the AI-isms Out of Your Content](https://contently.com/2025/10/14/how-to-edit-the-ai-isms-out-of-your-content-no-detectors-needed/) — "fix structure before wording."
- [MarTech — If your AI content feels generic, this is why](https://martech.org/if-your-ai-content-feels-generic-this-is-why/) — the safety-over-specificity mechanism.
- [GPTZero — Breaking free from GPT's rule of three](https://gptzero.me/news/the-rule-of-three/)
- [The Walrus — I Love the Em Dash—Too Bad If AI Does Too](https://thewalrus.ca/i-love-the-em-dash-too-bad-if-ai-does-too/)
- [conorbronsdon/avoid-ai-writing](https://github.com/conorbronsdon/avoid-ai-writing) — an existing skill for this exact job; tiered vocabulary, context profiles, never-inject guardrails.

Compiled 2026-09-01.
