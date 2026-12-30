import { afterEach, describe, expect, it, vi } from "vitest";
import { Context } from "../src/context";
import { createApp, Island, icons, islandPlugin } from "../src/island";
import type { IslandConfig } from "../src/types";

let host: HTMLDivElement;
let islands: Island[] = [];

function mount(config: IslandConfig = {}): Island {
  host = document.createElement("div");
  document.body.appendChild(host);
  const isl = new Island({ container: host, reduced: true, ...config });
  islands.push(isl);
  return isl;
}

const ptr = (type: string, props: Record<string, unknown> = {}): Event => {
  const ev = new Event(type);
  Object.assign(ev, { pointerType: "mouse", clientX: -10, clientY: -10, ...props });
  return ev;
};

afterEach(() => {
  for (const isl of islands) isl.destroy();
  islands = [];
  host?.remove();
  vi.useRealTimers();
});

describe("Island 状态机", () => {
  it("初始为空闲圆气泡", () => {
    const isl = mount();
    const snap = isl.snapshot();
    expect(snap.phase).toBe("idle");
    expect(snap.state).toBe("idle");
    expect(isl.el.getAttribute("aria-label")).toBe("AI 空闲中");
    expect(isl.root.dataset.theme).toBe("dark");
  });

  it("任务开始进入紧凑长条，结束时在同一尾部槽位显示完成并回到空闲", () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const isl = mount();
    const task = isl.start({ kind: "deploy", title: "部署到生产环境", detail: "3 个服务" });
    expect(isl.snapshot().phase).toBe("compact");
    expect(isl.w.t).toBe(224);
    expect(isl.cfg.container.querySelector("[data-c-title]")?.textContent).toBe("部署到生产环境");

    task.end({ status: "success", title: "部署完成" });
    expect(isl.snapshot().phase).toBe("settled");
    const tail = host.querySelector<HTMLElement>("[data-c-time]");
    expect(tail?.hidden).toBe(false);
    expect(tail?.textContent).toBe("完成");
    expect(host.querySelector<HTMLElement>("[data-c-ring]")?.hidden).toBe(true);

    vi.advanceTimersByTime(isl.cfg.settleMs);
    expect(isl.snapshot().phase).toBe("idle");
  });

  it("失败结算在尾部显示失败，reduced 下让位给等待圆点", () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const isl = mount();
    isl.start({ kind: "terminal", title: "构建" }).end({ status: "error", title: "构建失败" });
    expect(host.querySelector<HTMLElement>("[data-c-time]")?.textContent).toBe("失败");

    const waiting = isl.start({ kind: "wait", status: "waiting", title: "等待确认" });
    expect(isl.snapshot().phase).toBe("expanded");
    expect(host.querySelector<HTMLElement>("[data-c-wait]")?.hidden).toBe(false);
    expect(host.querySelector<HTMLElement>("[data-c-time]")?.hidden).toBe(true);
    waiting.remove();
    expect(isl.snapshot().phase).toBe("idle");
  });

  it("进度只写 CSS 变量，不重建长条内容", () => {
    const isl = mount();
    const task = isl.start({ kind: "terminal", title: "运行构建", progress: 0 });
    const title = host.querySelector<HTMLElement>("[data-c-title]");
    const ring = host.querySelector<HTMLElement>("[data-c-ring]");
    expect(ring?.hidden).toBe(false);
    expect(host.querySelector<HTMLElement>("[data-c-time]")?.hidden).toBe(true);
    const key = (isl as any)._cKey;

    task.setProgress(0.6);
    expect(ring?.style.getPropertyValue("--p")).toBe("0.600");
    expect((isl as any)._cKey).toBe(key);
    expect(host.querySelector("[data-c-title]")).toBe(title);
  });

  it("优先级排序并显示 +N", () => {
    const isl = mount();
    isl.start({ id: "a", kind: "read", title: "读取", priority: 1 });
    isl.start({ id: "b", kind: "inspect", title: "巡检", priority: 10 });
    const snap = isl.snapshot();
    expect(snap.primary?.id).toBe("b");
    expect(host.querySelector<HTMLElement>("[data-c-more]")?.textContent).toBe("+1");
  });

  it("悬停展开，悬停期间状态切换不缩小，移开才收起", () => {
    const isl = mount();
    isl.el.dispatchEvent(ptr("pointerenter"));
    expect(isl.snapshot().phase).toBe("expanded");

    const task = isl.start({ kind: "read", title: "读取 package.json" });
    expect(isl.snapshot().expanded).toBe(true);
    task.end({ status: "success" });
    expect(isl.snapshot().expanded).toBe(true);

    isl.el.dispatchEvent(ptr("pointerleave"));
    expect(isl.snapshot().phase).toBe("settled");
  });

  it("Esc 收起，键盘 Enter 展开", () => {
    const isl = mount();
    isl.el.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    expect(isl.expanded).toBe(true);
    isl.el.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    expect(isl.expanded).toBe(false);
  });

  it("等待确认时面板动作可点击并广播 island/action", () => {
    const root = new Context();
    const events: unknown[] = [];
    root.on("island/action", (e) => events.push(e));
    root.plugin(islandPlugin, { container: host, reduced: true });
    const isl = root.island as Island;
    islands.push(isl);
    const onSelect = vi.fn();
    isl.start({
      kind: "wait",
      status: "waiting",
      title: "等待确认",
      actions: [{ id: "approve", label: "确认", tone: "primary", onSelect }],
    });
    const btn = host.querySelector<HTMLButtonElement>(".di-btn");
    expect(btn?.textContent).toBe("确认");
    btn?.click();
    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(events).toEqual([{ taskId: "t1", actionId: "approve" }]);
  });

  it("状态由使用方注册：自定义状态驱动固定展开、尾部圆点与无障碍文案", () => {
    const isl = mount();
    const off = isl.state("blocked", { label: "已阻塞", pin: true, dot: true, busy: false, bow: -1.5 });
    const task = isl.start({ kind: "read", status: "blocked", title: "等待外部服务" });
    expect(isl.snapshot().phase).toBe("expanded");
    expect(isl.snapshot().state).toBe("blocked");
    expect(host.querySelector<HTMLElement>("[data-c-wait]")?.hidden).toBe(false);
    expect(host.querySelector<HTMLElement>("[data-c-time]")?.hidden).toBe(true);
    expect(isl.el.getAttribute("aria-label")).toBe("AI 状态：等待外部服务，已阻塞");

    task.update({ status: "running" });
    expect(isl.snapshot().phase).toBe("compact");
    expect(host.querySelector<HTMLElement>("[data-c-wait]")?.hidden).toBe(true);
    expect(host.querySelector<HTMLElement>("[data-c-time]")?.hidden).toBe(false);

    off();
    expect(isl.states.has("blocked")).toBe(false);
  });

  it("自定义终态在 update 时结算，尾部显示自定义文案与图标", () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const isl = mount();
    isl.state("cancelled", { label: "已取消", icon: icons.cross, terminal: true, bow: -0.9 });
    const task = isl.start({ kind: "deploy", title: "部署" });
    task.update({ status: "cancelled", title: "部署已取消" });
    expect(isl.snapshot().phase).toBe("settled");
    expect(isl.snapshot().state).toBe("cancelled");
    expect(isl.snapshot().settled?.status).toBe("cancelled");
    const tail = host.querySelector<HTMLElement>("[data-c-time]");
    expect(tail?.hidden).toBe(false);
    expect(tail?.textContent).toBe("已取消");
    expect(isl.el.getAttribute("aria-label")).toBe("AI 状态：部署已取消，已取消");
    expect(host.querySelector("[data-c-ico] svg")?.innerHTML).toContain("6.5 6.5");
  });

  it("未注册状态走通配兜底，缺省按活跃态呈现", () => {
    const isl = mount();
    isl.start({ status: "thinking", title: "思考" });
    expect(isl.snapshot().state).toBe("thinking");
    expect(host.querySelector<HTMLElement>("[data-c-time]")?.hidden).toBe(false);
    expect((isl as any).flow.t).toBe(1);

    const off = isl.state("*", { label: "处理中", busy: true, bow: 0.5 });
    expect(isl.el.getAttribute("aria-label")).toBe("AI 状态：思考，处理中");
    off();
  });

  it("kind 注册自定义图标，注销后回落到默认星芒", () => {
    const isl = mount();
    const off = isl.kind("inspect", { icon: icons.eye });
    isl.start({ kind: "inspect", title: "巡检" });
    expect(host.querySelector("[data-c-ico] svg")?.innerHTML).toContain("2.6 12");
    off();
    expect(host.querySelector("[data-c-ico] svg")?.innerHTML).toContain("21.5 12");
  });

  it("主题切换与销毁", () => {
    const isl = mount();
    isl.setTheme("light");
    expect(isl.root.dataset.theme).toBe("light");
    isl.destroy();
    islands = [];
    expect(host.querySelector(".di-root")).toBeNull();
  });

  it("createApp 挂载 island 服务，dispose 时销毁", () => {
    const app = createApp({
      container: (() => {
        host = document.createElement("div");
        document.body.appendChild(host);
        return host;
      })(),
      reduced: true,
    });
    expect(app.island).toBeInstanceOf(Island);
    app.dispose();
    expect(host.querySelector(".di-root")).toBeNull();
  });
});

describe("Island 动态贝塞尔", () => {
  it("轮廓是 20 段三次贝塞尔，加载中控制点随机漂移且路径变化", () => {
    const isl = mount({ reduced: false });
    isl.start({ kind: "terminal", title: "运行构建", progress: 0.2 });
    let t = (isl as any)._last;
    for (let i = 0; i < 160; i++) {
      t += 20;
      isl._tick(t);
    }
    const d1 = host.querySelector(".di-p-fill")?.getAttribute("d") || "";
    expect((d1.match(/C/g) || []).length).toBe(20);
    expect((isl as any)._dynW).toBeGreaterThan(0.5);
    for (let i = 0; i < 160; i++) {
      t += 20;
      isl._tick(t);
    }
    const d2 = host.querySelector(".di-p-fill")?.getAttribute("d") || "";
    expect(d2).not.toBe(d1);
    const moved = (isl as any)._dyn
      .slice(0, 12)
      .some((p: { p: number }, i: number) => Math.abs(p.p - [0.25, 0.5, 0.75][i % 3]) > 1e-4);
    expect(moved).toBe(true);
  });

  it("液态模态频率遵循 Rayleigh 二维色散比，高阶模态阻尼更大", () => {
    const isl = mount({ reduced: false });
    const modes = (isl as any)._modes as { k: number; w: number; z: number }[];
    expect(modes.map((m) => m.k)).toEqual([2, 3, 4, 5]);
    const w2 = modes[0].w;
    for (const m of modes) {
      expect(m.w / w2).toBeCloseTo(Math.sqrt((m.k * (m.k * m.k - 1)) / 6), 6);
    }
    for (let i = 1; i < modes.length; i++) expect(modes[i].z).toBeGreaterThan(modes[i - 1].z);
  });

  it("reduced-motion 下关闭动态偏移与挤压，形变仍走弹簧", () => {
    const isl = mount({ reduced: true });
    isl.start({ kind: "terminal", title: "运行构建", progress: 0.2 });
    let t = (isl as any)._last;
    for (let i = 0; i < 60; i++) {
      t += 20;
      isl._tick(t);
    }
    expect((isl as any)._dynW).toBe(0);
    expect((isl as any)._stT).toBe("scale(1.0000, 1.0000)");
    expect(isl.w.x).toBeGreaterThan(40);
  });
});
