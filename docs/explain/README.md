# Explain-back docs

One document per core module, written so the tech lead can defend every line in an interview. Each has:

1. how it works, in plain words;
2. a whiteboard version (steps and a diagram you can redraw from memory);
3. the invariants, and the tests that prove them;
4. trade-offs, and what was deliberately not done;
5. 8–10 senior-interviewer questions with strong answers.

| Module                                           | Milestone | Status                            |
| ------------------------------------------------ | --------- | --------------------------------- |
| Motion and design system                         | M1        | [written](motion.md)              |
| RLS, roles and invites                           | M2        | [written](rls.md)                 |
| Split maths                                      | M3        | [written](splits.md)              |
| Ledger (append-only events)                      | M3        | [written](ledger.md)              |
| Idempotency                                      | M3        | [in ledger.md](ledger.md)         |
| Debt simplification                              | M4        | [written](debt-simplification.md) |
| Real-time nudges                                 | M5        | [written](realtime.md)            |
| Sync engine                                      | M6        | [written](sync.md)                |
| Conflict resolution                              | M6        | [in sync.md](sync.md)             |
| Service worker and offline launch                | M7        | [written](pwa.md)                 |
| Performance on slow phones                       | M7        | [in pwa.md](pwa.md)               |
| Errors, logs, backups, schema changes, your data | M8        | [written](production.md)          |
