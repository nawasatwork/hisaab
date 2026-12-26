import { describe, expect, it, vi } from "vitest";
import { watchForUpdate } from "./client";

class FakeWorker extends EventTarget {
  constructor(public state: ServiceWorkerState) {
    super();
  }
  become(state: ServiceWorkerState) {
    this.state = state;
    this.dispatchEvent(new Event("statechange"));
  }
}

class FakeRegistration extends EventTarget {
  installing: FakeWorker | null = null;
  waiting: FakeWorker | null = null;
  found(worker: FakeWorker) {
    this.installing = worker;
    this.dispatchEvent(new Event("updatefound"));
  }
}

const reg = (r: FakeRegistration) => r as unknown as ServiceWorkerRegistration;
const inCharge = { controller: {} as ServiceWorker };
const firstVisit = { controller: null };

describe("watchForUpdate", () => {
  it("says so once a new release has installed while another is in charge", () => {
    const r = new FakeRegistration();
    const onUpdate = vi.fn();
    watchForUpdate(reg(r), inCharge, onUpdate);
    const next = new FakeWorker("installing");
    r.found(next);
    expect(onUpdate).not.toHaveBeenCalled();
    next.become("installed");
    expect(onUpdate).toHaveBeenCalledTimes(1);
  });

  it("says so at once if a release was already waiting when the page opened", () => {
    const r = new FakeRegistration();
    r.waiting = new FakeWorker("installed");
    const onUpdate = vi.fn();
    watchForUpdate(reg(r), inCharge, onUpdate);
    expect(onUpdate).toHaveBeenCalledTimes(1);
  });

  it("a first install isn't an update", () => {
    const r = new FakeRegistration();
    const onUpdate = vi.fn();
    watchForUpdate(reg(r), firstVisit, onUpdate);
    const first = new FakeWorker("installing");
    r.found(first);
    first.become("installed");
    expect(onUpdate).not.toHaveBeenCalled();
  });

  it("a release that fails to install says nothing", () => {
    const r = new FakeRegistration();
    const onUpdate = vi.fn();
    watchForUpdate(reg(r), inCharge, onUpdate);
    const broken = new FakeWorker("installing");
    r.found(broken);
    broken.become("redundant");
    expect(onUpdate).not.toHaveBeenCalled();
  });

  it("tells only once, however many releases arrive", () => {
    const r = new FakeRegistration();
    const onUpdate = vi.fn();
    watchForUpdate(reg(r), inCharge, onUpdate);
    for (let i = 0; i < 3; i++) {
      const next = new FakeWorker("installing");
      r.found(next);
      next.become("installed");
    }
    expect(onUpdate).toHaveBeenCalledTimes(1);
  });

  it("stops watching when asked", () => {
    const r = new FakeRegistration();
    const onUpdate = vi.fn();
    const stop = watchForUpdate(reg(r), inCharge, onUpdate);
    stop();
    const next = new FakeWorker("installing");
    r.found(next);
    next.become("installed");
    expect(onUpdate).not.toHaveBeenCalled();
  });
});
