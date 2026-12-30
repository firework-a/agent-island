/* 使用者侧插件示例：操作类型在这里通过 kind(name, { icon }) 定义，核心不认识它们 */
import type { Context } from "./context";
import { type Island, icons } from "./island";
import type { KindDef, Task } from "./types";

export const KINDS: Record<string, KindDef> = {
  thinking: { icon: icons.spark },
  search: { icon: icons.search },
  read: { icon: icons.file },
  edit: { icon: icons.pencil },
  terminal: { icon: icons.terminal },
  deploy: { icon: icons.bolt },
  browse: { icon: icons.globe },
  wait: { icon: icons.bell },
};

/* 运行时才注册的自定义类型：由"自定义动作"按钮触发，用来证明类型不写死 */
export const CUSTOM_KIND: Record<string, KindDef> = {
  inspect: { icon: icons.eye },
};

export const plugin = {
  name: "agent-demo",
  inject: ["island"],
  apply(ctx: Context): void {
    for (const [name, def] of Object.entries(KINDS)) {
      ctx.effect(() => ctx.island.kind(name, def));
    }
  },
};

export interface Step {
  kind: string;
  title: string;
  detail: string;
  ms?: number;
  progress?: boolean;
  endTitle?: string;
}

/* ───────── 示例剧本：模拟一个接管桌面的 AI ───────── */
export const STEPS: Step[] = [
  { kind: "thinking", title: "规划任务", detail: "目标：整理项目并构建桌面预览", ms: 1300 },
  { kind: "search", title: "检索项目文件", detail: "匹配 14 个文件", ms: 1150 },
  { kind: "read", title: "读取 package.json", detail: "42 行 · 依赖 6 个", ms: 1150 },
  { kind: "edit", title: "编辑 src/app.ts", detail: "+18 −6 行", ms: 1900 },
  { kind: "terminal", title: "运行 npm run build", detail: "vite build · 0 errors", ms: 2500, progress: true },
  { kind: "browse", title: "打开 localhost:5173", detail: "桌面预览已就绪", ms: 1400 },
  { kind: "wait", title: "等待确认：部署到生产环境", detail: "3 个服务将滚动更新，预计 25 秒" },
  {
    kind: "deploy",
    title: "部署到生产环境",
    detail: "3 个服务 · 滚动发布",
    ms: 2400,
    progress: true,
    endTitle: "部署完成 · 3 个服务已更新",
  },
];

export type SessionEvent =
  | { type: "run"; payload: { total: number } }
  | { type: "step"; payload: { index: number; state: "running" | "done" | "skipped"; step: Step } }
  | { type: "wait"; payload: { index: number; title: string } }
  | { type: "done"; payload: { skipped?: boolean } }
  | { type: "stop"; payload: Record<string, never> };

export interface SessionHooks {
  onEvent?: (type: string, payload: any) => void;
}

export function createSession(ctx: Context, hooks: SessionHooks = {}) {
  const island = ctx.island as Island;
  let token = 0;
  let running = false;
  const emit = (type: string, payload: unknown): void => {
    try {
      hooks.onEvent?.(type, payload);
    } catch (e) {
      console.error(e);
    }
  };

  const sleep = (ms: number, tk: number): Promise<boolean> =>
    new Promise((res) => setTimeout(() => res(tk === token), ms));

  const drive = (task: Task, ms: number, tk: number): Promise<boolean> =>
    new Promise((res) => {
      const t0 = performance.now();
      const tick = (): void => {
        if (tk !== token) {
          res(false);
          return;
        }
        const p = Math.min(1, (performance.now() - t0) / ms);
        task.setProgress(p);
        if (p >= 1) {
          res(true);
          return;
        }
        setTimeout(tick, 70);
      };
      tick();
    });

  const askConfirm = (step: Step, index: number): Promise<"approve" | "skip"> =>
    new Promise((resolve) => {
      let settled = false;
      const finish = (v: "approve" | "skip"): void => {
        if (settled) return;
        settled = true;
        resolve(v);
      };
      const task: Task = island.start({
        kind: "wait",
        status: "waiting",
        title: step.title,
        detail: step.detail,
        actions: [
          {
            id: "approve",
            label: "确认部署",
            tone: "primary",
            onSelect: () => {
              task.end({ status: "success", title: "已确认部署" });
              finish("approve");
            },
          },
          {
            id: "skip",
            label: "暂不",
            onSelect: () => {
              task.end({ status: "success", title: "已跳过部署" });
              finish("skip");
            },
          },
        ],
      });
      emit("wait", { index, title: step.title });
    });

  async function run(): Promise<void> {
    if (running) return;
    running = true;
    const tk = ++token;
    island.clear();
    emit("run", { total: STEPS.length });

    for (let i = 0; i < STEPS.length; i++) {
      if (tk !== token) return;
      const s = STEPS[i];
      emit("step", { index: i, state: "running", step: s });

      if (s.kind === "wait") {
        const decision = await askConfirm(s, i);
        if (tk !== token) return;
        if (decision !== "approve") {
          emit("step", { index: i, state: "skipped", step: s });
          emit("done", { skipped: true });
          running = false;
          return;
        }
        emit("step", { index: i, state: "done", step: s });
        await sleep(160, tk);
        continue;
      }

      const task = island.start({ kind: s.kind, title: s.title, detail: s.detail });
      if (s.progress) await drive(task, s.ms || 1000, tk);
      else await sleep(s.ms || 1000, tk);
      if (tk !== token) {
        task.remove();
        return;
      }

      task.end(s.endTitle ? { status: "success", title: s.endTitle } : { status: "success" });
      emit("step", { index: i, state: "done", step: s });
      await sleep(150, tk);
    }
    if (tk !== token) return;
    emit("done", {});
    running = false;
  }

  function stop(): void {
    token++;
    running = false;
    island.clear();
    emit("stop", {});
  }

  return { run, stop, isRunning: (): boolean => running };
}

/* 自定义动作：运行时注册一个全新的 kind，并用高优先级插入当前队列 */
export function runCustom(island: Island, onDone?: (task: Task) => void): Task {
  if (!island.kinds.has("inspect")) island.kind("inspect", CUSTOM_KIND.inspect);
  const task = island.start({
    kind: "inspect",
    title: "巡检 3 个桌面服务",
    detail: "已检查 0/3 · 优先级 10",
    priority: 10,
  });
  let step = 0;
  const timer = setInterval(() => {
    step++;
    task.update({ detail: `已检查 ${step}/3 · 优先级 10` });
    if (step >= 3) {
      clearInterval(timer);
      task.end({ status: "success", title: "巡检完成 · 3 项正常" });
      if (typeof onDone === "function") onDone(task);
    }
  }, 900);
  return task;
}
