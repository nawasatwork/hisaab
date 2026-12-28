import { reconnectDelay } from "@/lib/realtime/client-logic";
import { PUSH_BATCH_SIZE, type Op, type RejectKind } from "./protocol";
import { applyPage, type GroupSnapshot, type OutboxItem } from "./state";
import type { SyncStore } from "./store";
import type { FailReason, Transport } from "./transport";
import { reportClientError } from "@/monitoring/client";

/**
 * The device's sync engine (ADR 0005, ADR 0012). One per signed-in browser
 * tab, shared by every group screen.
 *
 * A sync run for a group is: push the queued changes (in order, in batches),
 * then pull everything after the cursor (page by page). Runs for one group
 * never overlap; asking while one is running queues exactly one more, so a
 * burst of nudges costs at most two runs.
 *
 * Nothing is ever dropped silently. A change stays queued until the server
 * accepts it ("done", then removed once a pull has brought the confirmed
 * record) or refuses it ("failed": shown to the person, who decides).
 */

export type GroupView = {
  /** The device copy has been read from storage (it may still be empty). */
  loaded: boolean;
  snapshot: GroupSnapshot | null;
  outbox: readonly OutboxItem[];
  /** The server says this user can't see the group any more. */
  gone: boolean;
};

export type EngineStatus = {
  /** The browser thinks it has a network. */
  online: boolean;
  /** The last request reached the server (false: it's down or unreachable). */
  reachable: boolean;
  /** Something only the person can fix: reload for a new version, or sign in again. */
  blocked: null | "update" | "signed-out";
};

export type SubmitOutcome =
  /** The server has it. */
  | { status: "saved" }
  /** Kept on this device; it goes when the connection allows. */
  | { status: "queued" }
  | { status: "rejected"; kind: RejectKind; error: string };

type Scheduler = (fn: () => void, ms: number) => () => void;

export type EngineDeps = {
  store: SyncStore;
  transport: Transport;
  /** Defaults to setTimeout. The simulator passes one it drives itself. */
  schedule?: Scheduler;
  random?: () => number;
  now?: () => number;
  /** Tell other tabs a group's stored copy changed (BroadcastChannel in the browser). */
  broadcast?: (groupId: string) => void;
  /** Also forget other copies of the last person's data, such as saved screens (ADR 0013). */
  onWipe?: () => Promise<void>;
};

type GroupState = {
  view: GroupView;
  running: Promise<void> | null;
  queued: Promise<void> | null;
  attempt: number;
  cancelRetry: (() => void) | null;
};

export const EMPTY_VIEW: GroupView = { loaded: false, snapshot: null, outbox: [], gone: false };
export const INITIAL_STATUS: EngineStatus = { online: true, reachable: true, blocked: null };

export class SyncEngine {
  private readonly store: SyncStore;
  private readonly transport: Transport;
  private readonly schedule: Scheduler;
  private readonly random: () => number;
  private readonly now: () => number;
  private readonly broadcast: (groupId: string) => void;
  private readonly onWipe: () => Promise<void>;
  private readonly groups = new Map<string, GroupState>();
  private readonly listeners = new Set<() => void>();
  private currentStatus: EngineStatus = INITIAL_STATUS;
  /** Settles once start() has checked whose copy this is. */
  private ready: Promise<void> = Promise.resolve();

  constructor(deps: EngineDeps) {
    this.store = deps.store;
    this.transport = deps.transport;
    this.schedule =
      deps.schedule ??
      ((fn, ms) => {
        const timer = setTimeout(fn, ms);
        return () => clearTimeout(timer);
      });
    this.random = deps.random ?? Math.random;
    this.now = deps.now ?? Date.now;
    this.broadcast = deps.broadcast ?? (() => {});
    this.onWipe = deps.onWipe ?? (async () => {});
  }

  /* ------------------------------------------------------- subscriptions */

  /** An arrow function, so React can pass it around unbound (useSyncExternalStore). */
  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  private notify() {
    for (const listener of this.listeners) listener();
  }

  /** The current view of a group. The same object until something changes (for useSyncExternalStore). */
  group(groupId: string): GroupView {
    return this.groups.get(groupId)?.view ?? EMPTY_VIEW;
  }

  status(): EngineStatus {
    return this.currentStatus;
  }

  private setStatus(patch: Partial<EngineStatus>) {
    const next = { ...this.currentStatus, ...patch };
    if (
      next.online === this.currentStatus.online &&
      next.reachable === this.currentStatus.reachable &&
      next.blocked === this.currentStatus.blocked
    ) {
      return;
    }
    this.currentStatus = next;
    this.notify();
  }

  private state(groupId: string): GroupState {
    let found = this.groups.get(groupId);
    if (!found) {
      found = { view: EMPTY_VIEW, running: null, queued: null, attempt: 0, cancelRetry: null };
      this.groups.set(groupId, found);
    }
    return found;
  }

  private setView(groupId: string, patch: Partial<GroupView>) {
    const g = this.state(groupId);
    g.view = { ...g.view, ...patch };
    this.notify();
  }

  /* ----------------------------------------------------------- lifecycle */

  /**
   * Begin for a signed-in user: a copy that belongs to someone else is wiped
   * first (a shared phone), then anything left queued from before is sent.
   */
  start(userId: string): Promise<void> {
    this.ready = (async () => {
      const owner = await this.store.owner();
      if (owner !== userId) {
        await this.store.clear();
        await this.onWipe();
        await this.store.setOwner(userId);
      }
    })();
    return this.ready.then(async () => {
      for (const groupId of await this.store.groupsWithPending()) {
        await this.reload(groupId);
        void this.sync(groupId);
      }
    });
  }

  /** Sign-out: forget everything on this device. */
  async wipe(): Promise<void> {
    for (const g of this.groups.values()) g.cancelRetry?.();
    this.groups.clear();
    await this.store.clear();
    await this.onWipe();
    this.notify();
  }

  /** How many changes haven't reached the server yet, across every group. */
  async unsentCount(): Promise<number> {
    let count = 0;
    for (const groupId of await this.store.groupsWithPending()) {
      count += (await this.store.outbox(groupId)).filter((i) => i.status === "pending").length;
    }
    return count;
  }

  /** Show what's stored for a group, then bring it up to date. */
  async open(groupId: string): Promise<void> {
    if (!this.group(groupId).loaded) await this.reload(groupId);
    await this.sync(groupId);
  }

  /** Re-read a group from storage (another tab changed it). */
  async reload(groupId: string): Promise<void> {
    // Never read before start() has made sure the copy is this user's.
    await this.ready;
    const [snapshot, outbox] = await Promise.all([
      this.store.snapshot(groupId),
      this.store.outbox(groupId),
    ]);
    this.setView(groupId, { loaded: true, snapshot, outbox });
  }

  /** The browser's online/offline signal. Coming back online sends at once. */
  setOnline(online: boolean): void {
    this.setStatus({ online });
    if (!online) return;
    for (const [groupId, g] of this.groups) {
      g.cancelRetry?.();
      g.cancelRetry = null;
      g.attempt = 0;
      if (g.view.loaded) void this.sync(groupId);
    }
  }

  /** Resolves once no group has a run in progress or queued. */
  async idle(): Promise<void> {
    for (;;) {
      const busy = [...this.groups.values()].flatMap((g) => [g.running, g.queued]).filter(Boolean);
      if (busy.length === 0) return;
      await Promise.all(busy);
    }
  }

  /* -------------------------------------------------------------- writes */

  /**
   * Queue a change and try to send it now. Waits up to `waitMs` for the
   * server's answer; past that, or without a connection, the change stays
   * queued and the outcome is "queued".
   *
   * `dropIfRejected`: for a form that's still open. A refusal removes the
   * change from the queue and comes back as the outcome, so the form can
   * show it; nothing is left behind for later.
   */
  async submit(
    groupId: string,
    op: Op,
    options: { waitMs: number; dropIfRejected?: boolean } = { waitMs: 0 },
  ): Promise<SubmitOutcome> {
    if (!this.group(groupId).loaded) await this.reload(groupId);
    const item: Omit<OutboxItem, "n"> = { groupId, op, status: "pending", madeAt: this.now() };
    const n = await this.store.add(item);
    this.setView(groupId, { outbox: [...this.group(groupId).outbox, { ...item, n }] });
    this.broadcast(groupId);

    if (!this.currentStatus.online || this.currentStatus.blocked) return { status: "queued" };
    const run = this.sync(groupId);
    if (options.waitMs <= 0) return { status: "queued" };

    let cancelTimer = () => {};
    const timedOut = new Promise<"timeout">((resolve) => {
      cancelTimer = this.schedule(() => resolve("timeout"), options.waitMs);
    });
    const finished = await Promise.race([run.then(() => "done" as const), timedOut]);
    cancelTimer();
    if (finished === "timeout") return { status: "queued" };

    const now = this.group(groupId).outbox.find((i) => i.n === n);
    if (!now || now.status === "done") return { status: "saved" };
    if (now.status === "failed" && now.problem) {
      if (options.dropIfRejected) await this.discard(groupId, n);
      return { status: "rejected", ...now.problem };
    }
    return { status: "queued" };
  }

  /** The person gave up on a refused change. */
  async discard(groupId: string, n: number): Promise<void> {
    await this.store.remove([n]);
    this.setView(groupId, { outbox: this.group(groupId).outbox.filter((i) => i.n !== n) });
    this.broadcast(groupId);
  }

  /** Send a refused change again, possibly changed ("record anyway", "edit on top"). */
  async resend(groupId: string, n: number, op: Op): Promise<void> {
    const item = this.group(groupId).outbox.find((i) => i.n === n);
    if (!item) return;
    await this.discard(groupId, n);
    await this.submit(groupId, op, { waitMs: 0 });
  }

  /* ---------------------------------------------------------------- sync */

  /**
   * Bring a group up to date: push, then pull. Calls while a run is going
   * share one follow-up run, which starts when the current one ends.
   */
  sync(groupId: string): Promise<void> {
    const g = this.state(groupId);
    if (g.queued) return g.queued;
    const previous = g.running ?? Promise.resolve();
    const next: Promise<void> = previous.then(async () => {
      g.queued = null;
      g.running = next;
      try {
        await this.run(groupId);
      } catch (error) {
        // A bug, not the network: keep the queue, try again later.
        console.error("sync: run failed", error);
        reportClientError(error, "sync.run");
        this.retryLater(groupId);
      } finally {
        if (g.running === next) g.running = null;
      }
    });
    g.queued = next;
    return next;
  }

  private retryLater(groupId: string) {
    const g = this.state(groupId);
    if (g.cancelRetry || !this.currentStatus.online || this.currentStatus.blocked) return;
    const delay = reconnectDelay(g.attempt++, this.random());
    g.cancelRetry = this.schedule(() => {
      g.cancelRetry = null;
      void this.sync(groupId);
    }, delay);
  }

  /** A request failed: decide what happens next. The run stops either way. */
  private async failed(groupId: string, reason: FailReason): Promise<void> {
    switch (reason) {
      case "network":
        this.setStatus({ reachable: false });
        this.retryLater(groupId);
        return;
      case "busy":
        this.setStatus({ reachable: true });
        this.retryLater(groupId);
        return;
      case "update":
        this.setStatus({ blocked: "update" });
        return;
      case "signed-out":
        this.setStatus({ blocked: "signed-out" });
        return;
      case "gone":
        await this.markGone(groupId);
        return;
    }
  }

  /** The user lost access: queued changes can't go, so they become problems. */
  private async markGone(groupId: string) {
    const refuse = (i: OutboxItem): OutboxItem =>
      i.status === "pending"
        ? {
            ...i,
            status: "failed",
            problem: {
              kind: "forbidden",
              error: "You're no longer in this group, so this change couldn't be saved.",
            },
          }
        : i;
    await this.store.update(this.group(groupId).outbox.map(refuse));
    this.setView(groupId, { outbox: this.group(groupId).outbox.map(refuse), gone: true });
  }

  private async run(groupId: string): Promise<void> {
    if (!this.group(groupId).loaded) await this.reload(groupId);
    if (this.currentStatus.blocked || this.group(groupId).gone) return;

    // 1. Push, oldest first, a batch at a time.
    let pushedAny = false;
    for (;;) {
      const pending = this.group(groupId).outbox.filter((i) => i.status === "pending");
      if (pending.length === 0) break;
      const batch = pending.slice(0, PUSH_BATCH_SIZE);
      const answer = await this.transport.push(
        groupId,
        batch.map((i) => i.op),
      );
      if (!answer.ok) return this.failed(groupId, answer.reason);
      this.setStatus({ reachable: true });

      const results = new Map(answer.value.results.map((r) => [r.opId, r]));
      const changed: OutboxItem[] = [];
      for (const item of batch) {
        const result = results.get(item.op.opId);
        if (!result) continue; // not reached: the server stopped early
        changed.push(
          result.status === "ok"
            ? { ...item, status: "done" }
            : { ...item, status: "failed", problem: { kind: result.kind, error: result.error } },
        );
      }
      if (changed.length > 0) {
        pushedAny = true;
        await this.store.update(changed);
        const byN = new Map(changed.map((i) => [i.n, i]));
        // Re-read the latest outbox: a change may have been queued meanwhile.
        this.setView(groupId, {
          outbox: this.group(groupId).outbox.map((i) => byN.get(i.n) ?? i),
        });
      }
      if (answer.value.stopped || changed.length < batch.length) {
        // The hourly write limit: pull what's there, send the rest later.
        this.retryLater(groupId);
        break;
      }
    }

    // 2. Pull everything after the cursor.
    let snapshot = this.group(groupId).snapshot;
    for (;;) {
      const answer = await this.transport.pull(groupId, snapshot?.seq ?? 0);
      if (!answer.ok) {
        if (pushedAny) this.broadcast(groupId);
        return this.failed(groupId, answer.reason);
      }
      this.setStatus({ reachable: true });
      snapshot = applyPage(snapshot, groupId, answer.value);
      await this.store.saveSnapshot(snapshot);
      if (!answer.value.more) break;
      this.setView(groupId, { snapshot });
    }

    // 3. Accepted changes are now in the confirmed copy: drop them from the
    // queue in the same update, so the screen never shows them missing.
    const done = new Set(
      this.group(groupId)
        .outbox.filter((i) => i.status === "done")
        .map((i) => i.n),
    );
    if (done.size > 0) await this.store.remove([...done]);
    this.state(groupId).attempt = 0;
    // Read the outbox again after the await: a change queued meanwhile must stay.
    this.setView(groupId, {
      snapshot,
      outbox: this.group(groupId).outbox.filter((i) => !done.has(i.n)),
    });
    this.broadcast(groupId);
  }
}
