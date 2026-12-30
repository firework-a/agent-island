/* 演示页逻辑：模拟一个接管桌面的 AI，全部通过公开 API 与 island 交互 */
import "./demo.css";
import { CUSTOM_KIND, createSession, KINDS, plugin, runCustom, STEPS } from "./agent-plugin";
import { Context, type Island, icons, islandPlugin } from "./index";

const $ = <T extends HTMLElement = HTMLElement>(id: string): T => document.getElementById(id) as T;
const ESC_MAP: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
const esc = (s: unknown): string => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ESC_MAP[c]);

/* 1. 先挂使用者插件（inject: ['island'] 会等待），再挂 island 服务 */
const app = new Context();
app.plugin(plugin);
app.plugin(islandPlugin, { top: 16, settleMs: 2600 });
const island = app.island as Island;

/* 2. 步骤面板 */
const stepsEl = $("steps");
const runBtn = $<HTMLButtonElement>("runBtn");
const customBtn = $<HTMLButtonElement>("customBtn");
const stopBtn = $<HTMLButtonElement>("stopBtn");

const LABELS: Record<string, string> = {
  pending: "待执行",
  running: "进行中",
  done: "完成",
  skipped: "已跳过",
  stopped: "已停止",
};
let rows: HTMLLIElement[] = [];

function rowHtml(title: string, detail: string, icon: string): string {
  return (
    `<span class="step-ico">${icon}</span>` +
    `<span class="step-text"><span class="step-title">${esc(title)}</span><span class="step-detail">${esc(detail)}</span></span>` +
    `<span class="step-chip">待执行</span>`
  );
}

function buildRows(): void {
  stepsEl.innerHTML = "";
  rows = STEPS.map((s) => {
    const def = KINDS[s.kind] || {};
    const li = document.createElement("li");
    li.className = "step";
    li.dataset.kind = s.kind;
    li.innerHTML = rowHtml(s.title, s.detail, (def.icon as string) || icons.spark);
    stepsEl.appendChild(li);
    return li;
  });
}

function paintRow(li: HTMLLIElement, state: string): void {
  const wait = li.dataset.kind === "wait";
  const cls = state === "running" && wait ? "is-running is-waiting" : `is-${state}`;
  li.className = `step ${cls}`;
  const chip = li.querySelector(".step-chip") as HTMLElement;
  chip.textContent = state === "running" && wait ? "等待确认" : LABELS[state] || state;
  if (state === "running") {
    li.classList.remove("is-new");
    void li.offsetWidth;
    li.classList.add("is-new");
  }
}

function setBusy(busy: boolean): void {
  runBtn.disabled = busy;
  $("runTxt").textContent = busy ? "接管中…" : "让 AI 接管桌面";
}

/* 3. 剧本与事件 */
const session = createSession(app, {
  onEvent(type, p) {
    if (type === "run") {
      for (const li of rows) paintRow(li, "pending");
      setBusy(true);
    } else if (type === "step") {
      const li = rows[p.index];
      if (li) paintRow(li, p.state);
    } else if (type === "done") {
      setBusy(false);
    } else if (type === "stop") {
      for (const li of rows) {
        if (li.classList.contains("is-running") || li.classList.contains("is-waiting")) paintRow(li, "stopped");
      }
      setBusy(false);
    }
  },
});

runBtn.addEventListener("click", () => {
  if (!session.isRunning()) session.run();
});
stopBtn.addEventListener("click", () => session.stop());

/* 主题切换：默认暗色，亮色为纸面气泡 */
const themeBtn = $("themeBtn");
let light = false;
themeBtn.addEventListener("click", () => {
  light = !light;
  island.setTheme(light ? "light" : "dark");
  themeBtn.textContent = light ? "暗色气泡" : "亮色气泡";
  themeBtn.setAttribute("aria-pressed", String(light));
});

customBtn.addEventListener("click", () => {
  const def = CUSTOM_KIND.inspect;
  const li = document.createElement("li");
  li.className = "step is-running is-new";
  li.dataset.kind = "inspect";
  li.innerHTML = rowHtml("巡检 3 个桌面服务", "运行时注册的新类型 · 优先级 10", def.icon as string);
  (li.querySelector(".step-chip") as HTMLElement).textContent = "进行中";
  stepsEl.appendChild(li);
  runCustom(island, () => {
    paintRow(li, "done");
    (li.querySelector(".step-detail") as HTMLElement).textContent = "运行时注册的新类型 · 3 项正常";
  });
});

/* 4. 状态回显 */
const stateEl = $("islandState");
app.on("island/change", (snap) => {
  stateEl.textContent =
    snap.phase + (snap.primary ? ` · ${snap.primary.kind}` : snap.settled ? ` · ${snap.settled.status}` : "");
  $("curKind").textContent = snap.primary ? snap.primary.kind : "—";
  $("curPhase").textContent = snap.phase;
  $("curQueue").textContent = String(snap.active.length);
});
setInterval(() => {
  const { w, h } = island.size;
  $("curSize").textContent = `${Math.round(w)} × ${Math.round(h)}`;
}, 100);

/* 5. 启动：稍等片刻自动演示一遍 */
buildRows();
setTimeout(() => {
  if (!session.isRunning()) session.run();
}, 900);
