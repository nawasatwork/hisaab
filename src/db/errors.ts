/**
 * Errors the database raises on purpose (drizzle/0002_*.sql) use custom
 * SQLSTATEs. This turns them into one typed error the UI can show, and leaves
 * anything else (a bug, an outage) to surface as a real failure.
 */
export type AppErrorKind =
  "unauthenticated" | "forbidden" | "not_found" | "conflict" | "stale" | "invalid" | "rate_limited";

const KINDS: Record<string, AppErrorKind> = {
  HA401: "unauthenticated",
  HA403: "forbidden",
  HA404: "not_found",
  HA409: "conflict",
  /** What the client acted on is out of date (a settle-up suggestion). */
  HA412: "stale",
  HA422: "invalid",
};

export class AppError extends Error {
  constructor(
    readonly kind: AppErrorKind,
    message: string,
  ) {
    super(message);
    this.name = "AppError";
  }
}

type PgLike = { code?: unknown; message?: unknown; cause?: unknown };

/** Find the Postgres error under Drizzle's wrapper (it nests the original in `cause`). */
function findPgError(error: unknown): PgLike | undefined {
  let current: unknown = error;
  for (let depth = 0; depth < 4 && current && typeof current === "object"; depth++) {
    const candidate = current as PgLike;
    if (typeof candidate.code === "string") return candidate;
    current = candidate.cause;
  }
  return undefined;
}

const sentence = (text: string) => text.charAt(0).toUpperCase() + text.slice(1) + ".";

/** An AppError for an intentional database refusal, or undefined for anything else. */
export function toAppError(error: unknown): AppError | undefined {
  if (error instanceof AppError) return error;
  const pg = findPgError(error);
  const kind = typeof pg?.code === "string" ? KINDS[pg.code] : undefined;
  if (!kind) return undefined;
  return new AppError(kind, sentence(String(pg?.message ?? "Something went wrong")));
}
