import { describe, expect, it, vi } from "vitest";
import { Context } from "../src/context";

describe("Context", () => {
  it("effect 在作用域销毁时自动清理", () => {
    const ctx = new Context();
    const cleanup = vi.fn();
    ctx.effect(() => cleanup);
    ctx.dispose();
    expect(cleanup).toHaveBeenCalledTimes(1);
  });

  it("provide 沿原型链可见，子作用域自动回收", () => {
    const root = new Context();
    const child = root.plugin((ctx) => {
      ctx.provide("svc", { value: 1 });
    });
    expect(root.svc).toEqual({ value: 1 });
    child.dispose();
    expect(root.svc).toBeUndefined();
  });

  it("inject 未就绪时挂起，provide 后执行", () => {
    const root = new Context();
    const apply = vi.fn();
    root.plugin({ inject: ["island"], apply });
    expect(apply).not.toHaveBeenCalled();
    root.plugin((ctx) => ctx.provide("island", { ok: true }));
    expect(apply).toHaveBeenCalledTimes(1);
    expect(apply.mock.calls[0][0].island).toEqual({ ok: true });
  });

  it("on 向上冒泡，broadcast 向下广播", () => {
    const root = new Context();
    const child = new Context(root);
    const onRoot = vi.fn();
    const onChild = vi.fn();
    root.on("ping", onRoot);
    child.on("pong", onChild);

    child.emit("ping", 1);
    expect(onRoot).toHaveBeenCalledWith(1);

    root.broadcast("pong", 2);
    expect(onChild).toHaveBeenCalledWith(2);
  });

  it("父作用域 dispose 级联回收子作用域与监听", () => {
    const root = new Context();
    const child = root.plugin(() => {});
    const cleanup = vi.fn();
    child.effect(() => cleanup);
    const listener = vi.fn();
    child.on("x", listener);

    root.dispose();
    expect(cleanup).toHaveBeenCalledTimes(1);
    child.emit("x");
    expect(listener).not.toHaveBeenCalled();
  });
});
