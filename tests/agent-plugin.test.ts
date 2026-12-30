import { afterEach, describe, expect, it, vi } from "vitest";
import { createSession, KINDS, plugin, runCustom, STEPS } from "../src/agent-plugin";
import { Context } from "../src/context";
import { type Island, islandPlugin } from "../src/island";

let host: HTMLDivElement;

function setup(): Context {
  host = document.createElement("div");
  document.body.appendChild(host);
  const app = new Context();
  app.plugin(plugin);
  app.plugin(islandPlugin, { container: host, reduced: true });
  return app;
}

afterEach(() => {
  vi.useRealTimers();
  host?.remove();
});

describe("agent-plugin 示例插件", () => {
  it("inject 等待 island 就绪后再注册全部类型", () => {
    const app = setup();
    const island = app.island as Island;
    for (const name of Object.keys(KINDS)) expect(island.kinds.has(name)).toBe(true);
    app.dispose();
    expect(island.kinds.size).toBe(0);
  });

  it("剧本包含等待确认步骤，可创建会话", () => {
    const app = setup();
    const session = createSession(app);
    expect(STEPS.some((s) => s.kind === "wait")).toBe(true);
    expect(session.isRunning()).toBe(false);
  });

  it("runCustom 运行时注册类型，完成后结算成功", () => {
    vi.useFakeTimers();
    const app = setup();
    const island = app.island as Island;
    const onDone = vi.fn();
    runCustom(island, onDone);
    expect(island.kinds.has("inspect")).toBe(true);
    expect(island.snapshot().primary?.kind).toBe("inspect");
    vi.advanceTimersByTime(2700);
    expect(onDone).toHaveBeenCalledTimes(1);
    expect(island.snapshot().settled?.status).toBe("success");
  });
});
