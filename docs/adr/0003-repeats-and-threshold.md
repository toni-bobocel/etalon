# Repeats and a threshold, not temperature zero

## Context

Running the suite at temperature 0 makes it stable, but production rarely runs there, and a prompt that only works on the most likely completion is fragile in a way the suite would hide.

## Decision

A suite sets `repeat` (1 to 20) and `threshold`, the share of attempts that must pass. Each attempt is recorded separately. The pass rate is compared at two decimals, so the 0.67 people write accepts two out of three.

## Consequences

Flaky cases show up as a pass rate rather than a coin toss, and the diff reports how much a case moved. Repeats multiply the cost of recording, so the default stays at 1 and suites raise it where the answers vary.
