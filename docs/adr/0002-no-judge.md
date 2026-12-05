# No model as a judge

## Context

Many evaluation tools grade an answer by asking another model whether it is good. That catches tone and helpfulness, which plain checks cannot.

## Decision

etalon ships with deterministic checks only: JSON fields, exact and listed values, contained words, regular expressions and length.

## Consequences

A failing case says which field came back wrong, and two people reading the same run reach the same verdict. Suites have to be written so that the answer is checkable, which in practice means asking for structured output, and that tends to make the prompt better too. Free-form writing is out of reach for now. A judge could be added as one more check type, recorded like any other call so it replays in CI.
