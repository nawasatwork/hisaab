# ADR 0001: Record architecture decisions

- Status: Accepted
- Date: 2026-12-22

## Context

Hisaab is a portfolio project whose value lies in decisions that can be defended: why this sync model, why this host, why not a CRDT. Decisions made in chat get lost. Decisions written down after the fact get rationalised.

## Decision

Every significant decision (architecture, library, data model, conflict rule, hosting, design direction) gets an ADR in `docs/adr/NNNN-kebab-title.md`, written when the decision is made. Each ADR has:

- **Context**: the forces at play, including constraints such as "strictly free".
- **Options**: two or three real alternatives, with trade-offs.
- **Decision**: what we chose, and who chose it.
- **Consequences**: what gets easier, what gets harder, and what we must now watch.

ADRs are immutable once accepted. A changed decision gets a new ADR that supersedes the old one, and both stay.

Process: Claude proposes the options with a recommendation, the tech lead decides, and the ADR is merged with the PR that first depends on it.

## Consequences

- The [ADR index](README.md) doubles as the interview narrative.
- Writing an ADR slows a decision a little. That is the point.
