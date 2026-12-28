# Runbook: restore from a backup

ADR 0014, decision 2. Nightly at 02:30 Pakistan time, `.github/workflows/backup.yml` dumps production with a Postgres 17 client and pipes the dump straight into [age](https://age-encryption.org), encrypted to the tech lead's public key. The encrypted file is kept 30 days as a workflow artifact. A failed run sends GitHub's failure email.

Two ways back, from fastest:

1. **Within 6 hours: Neon's instant restore.** Neon console → the project → Backup & Restore → pick a time before the problem. Restores the whole branch in place. Use this for "we just broke something".
2. **Up to 30 days: a nightly backup.** The drill below, then the "Restore into production" steps.

## The drill (do this every milestone, and after changing the schema)

Needs Docker running, `gh` signed in, and the age private key file. Nothing else is installed: age and Postgres run in containers.

```sh
pnpm backup:drill --key /path/to/hisaab-backup-key.txt
```

It downloads the latest successful nightly backup, decrypts it (the key folder is mounted read-only into a container), restores it into an empty Postgres 17, and checks:

- every group's balances sum to zero;
- every group's ledger seqs are gapless;
- every expense version's splits add up to its amount;
- row counts and the number of applied migrations.

It times every step and deletes the decrypted dump at the end. `--file <backup.dump.age>` uses a file already downloaded. `--self-test` runs the same path on the local database with a throwaway key, without production data.

### Drill log

| Date       | Backup                          | Result     | Download | Decrypt | Start Postgres | Restore | Checks | Total  |
| ---------- | ------------------------------- | ---------- | -------- | ------- | -------------- | ------- | ------ | ------ |
| 2026-12-28 | self-test (local data, 359 KB)  | RESTORE OK | —        | 1.8 s   | 3.4 s          | 0.8 s   | 1.1 s  | 13.4 s |
| _pending_  | first production nightly backup |            |          |         |                |         |        |        |

The self-test also dumped and encrypted (3.3 s) and made a key (3.0 s); its local database had 219 groups, 511 expenses and 385 accounts, mostly from test runs. The first run of a session takes longer (31 s): Docker pulls the images and the age container installs age.

## Restore into production (a real emergency)

1. Announce it: anything written after the backup is lost unless it's re-entered.
2. In the Neon console, add a new, empty database to the production branch (Databases → New database, e.g. `restored`), and put its connection string in your terminal's environment as `RESTORE_URL`. Don't paste it anywhere else.
3. Decrypt and restore into it:
   ```sh
   docker run --rm -v "<folder with key>:/k:ro" -v "<folder with backup>:/b" alpine:3.21 \
     sh -c 'apk add -q age && age -d -i /k/hisaab-backup-key.txt -o /b/restore.dump /b/backup.dump.age'
   docker run --rm -e RESTORE_URL -v "<folder with backup>:/b:ro" postgres:17-alpine \
     sh -c 'pg_restore --no-owner --exit-on-error -d "$RESTORE_URL" /b/restore.dump'
   ```
   The roles `hisaab_app` and `hisaab_auth` already exist in the branch (roles are shared by its databases), so the grants restore as they were.
4. Run the drill's checks against it (`pnpm backup:drill` prints the SQL it uses in `scripts/backup/restore-drill.ts`).
5. Point Vercel's `DATABASE_URL` at the restored database, redeploy, and check `/api/health`.
6. Delete `restore.dump`.
