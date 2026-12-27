/**
 * The restore drill (ADR 0014; docs/runbooks/restore.md): take a nightly
 * backup, decrypt it, restore it into an empty Postgres 17, check it, and
 * time every step. Everything runs in Docker: no Postgres or age install.
 *
 *   pnpm backup:drill --key <path to age private key>
 *       the latest successful nightly backup (needs `gh` signed in)
 *   pnpm backup:drill --key <path> --file <backup.dump.age>
 *       a backup already downloaded
 *   pnpm backup:drill --self-test
 *       no production data: dumps the local database (DATABASE_URL in
 *       .env.local) exactly as the nightly job does, with a throwaway key,
 *       then restores that. Proves the procedure end to end.
 *
 * The private key is only ever mounted read-only into a container; it's
 * never printed, copied or logged. The decrypted dump is deleted at the end.
 */
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { loadEnvConfig } from "@next/env";

const PG = "postgres:17-alpine";
const AGE = "alpine:3.21";
const PORT = 55433;
const CONTAINER = "hisaab-restore-drill";

type Step = { name: string; seconds: number };
const steps: Step[] = [];

function timed<T>(name: string, fn: () => T): T {
  const start = performance.now();
  const result = fn();
  const seconds = (performance.now() - start) / 1000;
  steps.push({ name, seconds });
  console.log(`  ✓ ${name} (${seconds.toFixed(1)} s)`);
  return result;
}

function run(cmd: string, args: string[], opts: { input?: string; quiet?: boolean } = {}): string {
  const res = spawnSync(cmd, args, {
    encoding: "utf8",
    input: opts.input,
    maxBuffer: 256 * 1024 * 1024,
  });
  if (res.status !== 0) {
    throw new Error(`${cmd} ${args[0] ?? ""} failed:\n${res.stderr || res.stdout}`);
  }
  return res.stdout;
}

/** Runs age in a throwaway container, with the given folders mounted. */
function age(mounts: string[], script: string): string {
  return run("docker", [
    "run",
    "--rm",
    ...mounts.flatMap((m) => ["-v", m]),
    AGE,
    "sh",
    "-c",
    `apk add -q --no-progress age >/dev/null && ${script}`,
  ]);
}

function psql(sql: string): string {
  return run("docker", [
    "exec",
    CONTAINER,
    "psql",
    "-U",
    "postgres",
    "-d",
    "restored",
    "-v",
    "ON_ERROR_STOP=1",
    "-At",
    "-c",
    sql,
  ]).trim();
}

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i === -1 ? undefined : process.argv[i + 1];
}

function main() {
  const selfTest = process.argv.includes("--self-test");
  const work = mkdtempSync(join(tmpdir(), "hisaab-drill-"));
  let keyFile = arg("key") ? resolve(arg("key")!) : undefined;
  let backup = arg("file") ? resolve(arg("file")!) : undefined;

  console.log(`Restore drill${selfTest ? " (self-test, local data, throwaway key)" : ""}\n`);
  try {
    if (selfTest) {
      loadEnvConfig(process.cwd());
      const url = process.env.DATABASE_URL;
      if (!url) throw new Error("DATABASE_URL isn't set (.env.local)");
      // The container reaches the host's database through host.docker.internal.
      const fromDocker = url.replace(/@(localhost|127\.0\.0\.1)/, "@host.docker.internal");
      keyFile = join(work, "drill-key.txt");
      timed("make a throwaway key", () =>
        age([`${work}:/w`], "age-keygen -o /w/drill-key.txt 2>/dev/null"),
      );
      const recipient = age([`${work}:/w:ro`], "age-keygen -y /w/drill-key.txt").trim();
      backup = join(work, "backup.dump.age");
      timed("dump and encrypt, as the nightly job does", () => {
        const dump = spawnSync(
          "docker",
          [
            "run",
            "--rm",
            "-e",
            `DATABASE_URL=${fromDocker}`,
            PG,
            "sh",
            "-c",
            'pg_dump --format=custom --compress=9 --no-owner "$DATABASE_URL"',
          ],
          { maxBuffer: 1024 * 1024 * 1024 },
        );
        if (dump.status !== 0) throw new Error(`pg_dump failed: ${dump.stderr}`);
        writeFileSync(join(work, "plain.dump"), dump.stdout);
        age([`${work}:/w`], `age -r ${recipient} -o /w/backup.dump.age /w/plain.dump`);
        rmSync(join(work, "plain.dump"));
      });
    }

    if (!keyFile || !existsSync(keyFile)) throw new Error("pass --key <age private key file>");

    if (!backup) {
      backup = timed("download the latest nightly backup", () => {
        const id = run("gh", [
          "run",
          "list",
          "--workflow",
          "backup.yml",
          "--status",
          "success",
          "--limit",
          "1",
          "--json",
          "databaseId",
          "--jq",
          ".[0].databaseId",
        ]).trim();
        if (!id) throw new Error("no successful backup run found");
        run("gh", ["run", "download", id, "--dir", work]);
        const found = readdirSync(work, { recursive: true })
          .map(String)
          .find((f) => f.endsWith("backup.dump.age"));
        if (!found) throw new Error("the run has no backup file");
        return join(work, found);
      });
    }
    const encryptedKb = Math.round(statSync(backup).size / 1024);

    // Decrypt into the work folder; the key folder is mounted read-only.
    const plain = join(work, "restore.dump");
    timed("decrypt", () =>
      age(
        [`${dirname(keyFile!)}:/k:ro`, `${dirname(backup!)}:/in:ro`, `${work}:/out`],
        `age -d -i /k/${basename(keyFile!)} -o /out/restore.dump /in/${basename(backup!)}`,
      ),
    );

    spawnSync("docker", ["rm", "-f", CONTAINER], { stdio: "ignore" });
    timed("start an empty Postgres 17", () => {
      run("docker", [
        "run",
        "-d",
        "--name",
        CONTAINER,
        "-e",
        "POSTGRES_PASSWORD=drill",
        "-e",
        "POSTGRES_DB=restored",
        "-p",
        `127.0.0.1:${PORT}:5432`,
        "-v",
        `${work}:/drill:ro`,
        PG,
      ]);
      for (let i = 0; i < 60; i++) {
        const ready = spawnSync("docker", [
          "exec",
          CONTAINER,
          "pg_isready",
          "-U",
          "postgres",
          "-d",
          "restored",
        ]);
        if (ready.status === 0) {
          // pg_isready answers during the image's init restart; wait for a real query.
          const q = spawnSync("docker", [
            "exec",
            CONTAINER,
            "psql",
            "-U",
            "postgres",
            "-d",
            "restored",
            "-c",
            "select 1",
          ]);
          if (q.status === 0) return;
        }
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1000);
      }
      throw new Error("Postgres didn't start");
    });

    timed("restore", () => {
      // Roles live outside the dump (they're cluster-wide). The grants in it need them.
      psql("create role hisaab_app nologin; create role hisaab_auth nologin;");
      run("docker", [
        "exec",
        CONTAINER,
        "pg_restore",
        "-U",
        "postgres",
        "-d",
        "restored",
        "--no-owner",
        "--exit-on-error",
        "/drill/restore.dump",
      ]);
    });

    const checks = timed("check", () => {
      const counts = psql(`
        select string_agg(t || '=' || n, ' ' order by t) from (
          select 'groups' t, count(*) n from public.groups
          union all select 'members', count(*) from public.group_members
          union all select 'expenses', count(*) from public.expenses
          union all select 'expense_versions', count(*) from public.expense_versions
          union all select 'payments', count(*) from public.settlements
          union all select 'ledger_events', count(*) from public.ledger_events
          union all select 'accounts', count(*) from auth."user"
        ) c`);
      const migrations = psql("select count(*) from drizzle.__drizzle_migrations");
      const unbalanced = psql(`
        select count(*) from (
          select g.id from public.groups g cross join lateral app.group_balances(g.id) b
          group by g.id having sum(b.balance) <> 0) x`);
      const gaps = psql(`
        select count(*) from (
          select group_id from public.ledger_events
          group by group_id having max(seq) <> count(*)) x`);
      const badSplits = psql(`
        select count(*) from public.expense_versions v
        where (select coalesce(sum(s.amount), 0) from public.expense_splits s
               where s.expense_id = v.expense_id and s.version = v.version) <> v.amount
          and not v.deleted`);
      return { counts, migrations, unbalanced, gaps, badSplits };
    });

    const ok = checks.unbalanced === "0" && checks.gaps === "0" && checks.badSplits === "0";
    const total = steps.reduce((s, x) => s + x.seconds, 0);
    console.log(`
Backup:      ${encryptedKb} KB encrypted
Rows:        ${checks.counts}
Migrations:  ${checks.migrations} applied
Balances:    ${checks.unbalanced === "0" ? "every group sums to zero" : `${checks.unbalanced} groups DON'T sum to zero`}
Ledger seqs: ${checks.gaps === "0" ? "gapless in every group" : `${checks.gaps} groups have gaps`}
Splits:      ${checks.badSplits === "0" ? "every expense's splits add up" : `${checks.badSplits} versions don't add up`}
Total:       ${total.toFixed(1)} s
Result:      ${ok ? "RESTORE OK" : "RESTORE FAILED CHECKS"}`);
    if (!ok) process.exitCode = 1;
  } finally {
    spawnSync("docker", ["rm", "-f", CONTAINER], { stdio: "ignore" });
    // The decrypted dump (and a self-test's throwaway key) never outlive the drill.
    rmSync(work, { recursive: true, force: true });
  }
}

main();
