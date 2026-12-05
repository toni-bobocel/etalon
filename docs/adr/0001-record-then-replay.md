# Record, then replay

## Context

A suite that calls the model on every CI run needs a key in CI, costs money on every push, and gives a different answer when the model is sampled at a temperature above zero. A red check that turns green on retry teaches people to retry.

## Decision

Every answer is stored next to the suite under `.etalon/recordings`, keyed by a SHA-256 of the endpoint, model, temperature, max tokens, system prompt, rendered prompt and attempt number. `run` uses a recording when there is one. `--replay` refuses to call anything and fails on a missing recording; `--fresh` calls everything and overwrites.

## Consequences

CI is free, offline and repeatable, and the recordings are reviewed with the prompt that produced them. Changing a prompt changes its keys, so the author has to record once against the real model before CI can pass, which is the moment someone should look at the answers anyway. Old recordings are never cleaned up automatically; deleting the folder and recording again is the reset.
