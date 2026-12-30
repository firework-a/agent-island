/* Agent Island 运行时：悬浮气泡状态 + 弹簧与贝塞尔形变 + 极简内容
 * 核心不认识任何"操作类型"：类型只是使用者通过 kind() 注册的图标与呈现，缺省有通配兜底
 * 交互约定：鼠标悬停即展开并保持展开（含空闲、完成、待机状态），移开才收起；等待确认固定展开
 * 性能约定：内容节点一次建好、按需改文字（不在指针下重建 DOM）；渲染不读布局（尺寸交给 ResizeObserver）；
 *           进度更新只写 CSS 变量；帧循环只写样式
 */
import "./island.css";
import { Context, type Listener } from "./context";
import { clamp, pad2, Spring } from "./spring";
import type {
  IslandConfig,
  KindDef,
  Phase,
  SettledInfo,
  Snapshot,
  StateDef,
  Task,
  TaskInput,
  TaskPatch,
  TaskResult,
  Theme,
} from "./types";

const SVG_ATTR = 'fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"';
const svg = (inner: string): string => `<svg viewBox="0 0 24 24" aria-hidden="true" ${SVG_ATTR}>${inner}</svg>`;

export const icons = {
  spark: svg(
    '<path d="M12 2.5C12.6 8.2 15.8 11.4 21.5 12C15.8 12.6 12.6 15.8 12 21.5C11.4 15.8 8.2 12.6 2.5 12C8.2 11.4 11.4 8.2 12 2.5Z" fill="currentColor" stroke="none"/>'
  ),
  check: svg('<path d="M5 12.6l4.4 4.4L19 7.4"/>'),
  cross: svg('<path d="M6.5 6.5l11 11M17.5 6.5l-11 11"/>'),
  terminal: svg('<path d="M4.5 7l4.2 5-4.2 5M11.5 17h8"/>'),
  file: svg('<path d="M6.5 3.5h7l4 4V20.5h-11z"/><path d="M13.5 3.5v4h4"/>'),
  pencil: svg(
    '<path d="M4 20l.9-4.2L16.4 4.3a1.6 1.6 0 0 1 2.3 0l1 1a1.6 1.6 0 0 1 0 2.3L8.2 19.1z"/><path d="M14.5 6.2l3.3 3.3"/>'
  ),
  globe: svg(
    '<circle cx="12" cy="12" r="8.5"/><path d="M3.5 12h17M12 3.5c2.6 2.4 3.9 5.2 3.9 8.5s-1.3 6.1-3.9 8.5c-2.6-2.4-3.9-5.2-3.9-8.5s1.3-6.1 3.9-8.5z"/>'
  ),
  search: svg('<circle cx="10.6" cy="10.6" r="6.3"/><path d="M15.4 15.4l4.6 4.6"/>'),
  eye: svg(
    '<path d="M2.6 12S6 5.8 12 5.8 21.4 12 21.4 12 18 18.2 12 18.2 2.6 12 2.6 12z"/><circle cx="12" cy="12" r="2.7"/>'
  ),
  bolt: svg('<path d="M13.2 2.6L5.6 13.4h5.2L9.8 21.4l8.6-12.2h-5.5z" fill="currentColor" stroke="none"/>'),
  bell: svg('<path d="M6 16.4v-5a6 6 0 1 1 12 0v5l1.6 2H4.4zM10 20.8a2 2 0 0 0 4 0"/>'),
};

export type IconName = keyof typeof icons;
export const iconNames = Object.keys(icons) as IconName[];

const ESC_MAP: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
const esc = (s: unknown): string => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ESC_MAP[c]);

const DEFAULT_KIND: KindDef = { icon: icons.spark };
const DEFAULT_STATE: StateDef = { busy: true, bow: (expanded) => (expanded ? 1.3 : 0.8) };

interface ResolvedConfig {
  container: HTMLElement;
  top: number;
  theme: Theme;
  barWidth: number;
  compactHeight: number;
  settleHeight: number;
  idleSize: number;
  expandedWidth: number;
  compactRadius: number;
  expandedRadius: number;
  idleRadius: number;
  settleMs: number;
}

const DEFAULTS: Omit<ResolvedConfig, "container"> = {
  top: 16,
  theme: "dark",
  barWidth: 224,
  compactHeight: 40,
  settleHeight: 40,
  idleSize: 40,
  expandedWidth: 360,
  compactRadius: 20,
  expandedRadius: 22,
  idleRadius: 20,
  settleMs: 2400,
};

interface DynPoint {
  p: number;
  pt: number;
  r: number;
  rt: number;
  next: number;
}

/* 边界法向位移的傅里叶模态：每个模态是一个带 Lamb 阻尼的谐振子
 * 频率比取自 Rayleigh 二维液滴色散关系 ω_n ∝ √(n(n²−1))（n = 2 为基频四极模）
 * 阻尼比按 Lamb 黏性衰减 Γ_n ∝ (n−1)(2n+1) 缩放，高阶模态衰减更快
 */
interface Mode {
  k: number;
  w: number;
  z: number;
  x: number;
  v: number;
  ph: number;
  weight: number;
  next: number;
}

const MODE_WEIGHTS = [1, 0.55, 0.32, 0.2];

const fmtDur = (s: number): string => {
  if (s < 60) return `${(Math.round(s * 10) / 10).toFixed(1)}s`;
  return `${Math.floor(s / 60)}:${pad2(Math.floor(s % 60))}`;
};

const iconCache = new WeakMap<Element, string>();

export class Island {
  readonly cfg: ResolvedConfig;
  readonly reduced: boolean;
  kinds = new Map<string, KindDef>();
  states = new Map<string, StateDef>();
  tasks = new Map<string, Task>();
  expanded = false;
  settled: SettledInfo | null = null;

  w: Spring;
  h: Spring;
  r: Spring;
  e: Spring;
  a: Spring;
  bow: Spring;
  flow: Spring;

  root!: HTMLDivElement;
  el!: HTMLDivElement;
  xEl!: HTMLDivElement;

  _ctx: Context | null = null;
  private _seq = 0;
  private _settleTimer: ReturnType<typeof setTimeout> | 0 = 0;
  private _pinned = false;
  private _hover = false;
  private _autoOpen = false;
  private _hasPrimary = false;
  private _hasSettled = false;
  private _cKey = "";
  private _xKey = "";
  private _actSig = "";
  private _view: "idle" | "active" | "settled" = "idle";
  private _vw = 1024;
  private _xw: number;
  private _m = { x: 64 };
  private _elapsedAt = 0;
  private _raf = 0;
  private _shapeKey = "";
  private _ringOn = false;
  private _dynW = 0;
  private _dyn: DynPoint[] = [];
  private _modes: Mode[] = [];
  private _pulseKey = "";
  private _stW = "";
  private _stH = "";
  private _stE = "";
  private _stA = "";
  private _stT = "";
  private _springs: Spring[] = [];
  private _ro!: ResizeObserver;
  private _last = 0;
  private _loop!: (now: number) => void;

  private _clipEl!: HTMLDivElement;
  private _compactLayer!: HTMLDivElement;
  private _pFill!: SVGPathElement;
  private _pRing!: SVGPathElement;
  private _cIco!: HTMLElement;
  private _cTitle!: HTMLElement;
  private _cMore!: HTMLElement;
  private _indTime!: HTMLElement;
  private _indRing!: HTMLElement;
  private _indWait!: HTMLElement;
  private _xIco!: HTMLElement;
  private _xTitle!: HTMLElement;
  private _xDetail!: HTMLElement;
  private _xMeta!: HTMLElement;
  private _xWait!: HTMLElement;
  private _elEl!: HTMLElement;
  private _xActions!: HTMLElement;

  private _onClick!: (ev: MouseEvent) => void;
  private _onEnter!: (ev: PointerEvent) => void;
  private _onLeave!: (ev: PointerEvent) => void;
  private _onKey!: (ev: KeyboardEvent) => void;
  private _onFocus!: () => void;
  private _onBlur!: () => void;
  private _onResize!: () => void;

  constructor(config: IslandConfig = {}) {
    this.cfg = {
      ...DEFAULTS,
      ...config,
      container: config.container || document.body,
      theme: config.theme === "light" ? "light" : "dark",
    };
    this.reduced =
      config.reduced ?? (typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches);
    this._xw = this.cfg.expandedWidth;
    // 内建状态只是默认定义，使用方可以覆盖或注册任意新状态
    this.states.set("running", { label: "进行中", busy: true, bow: (e) => (e ? 1.3 : 0.8) });
    this.states.set("waiting", { label: "等待确认", pin: true, dot: true, busy: false, bow: -2.0 });
    this.states.set("success", { label: "完成", icon: icons.check, terminal: true, bow: 0.7 });
    this.states.set("error", { label: "失败", icon: icons.cross, terminal: true, bow: -1.3 });

    this._build();
    this._bind();

    // 与参考角色同一套手感：形状走接近临界阻尼的弹簧，快而稳
    this.w = new Spring(this.cfg.idleSize, 9.0, 0.82);
    this.h = new Spring(this.cfg.idleSize, 10.0, 0.82);
    this.r = new Spring(this.cfg.idleRadius, 12.0, 0.9);
    this.e = new Spring(0, 10.0, 0.9); // 展开混合
    this.a = new Spring(0, 10.0, 0.92); // 长条内容（进行中 / 结算）存在权重
    this.bow = new Spring(0, 6.5, 1.0); // 形状情绪：临界阻尼，状态切换时只平滑过渡不冲过头
    this.flow = new Spring(0, 5.0, 1.0); // 加载态权重：由轮廓自身的轻微起伏表达加载中
    this._springs = [this.w, this.h, this.r, this.e, this.a, this.bow, this.flow];

    // 动态贝塞尔：每条边 3 个内部节点的沿边位置与控制柄张力（错峰换目标 + 平滑追踪）
    const t0 = performance.now();
    for (let i = 0; i < 12; i++) {
      const p = [0.25, 0.5, 0.75][i % 3];
      this._dyn.push({ p, pt: p, r: 0, rt: 0, next: t0 + 250 + i * 80 + Math.random() * 300 });
    }
    // 液态模态 n = 2..5：基频周期约 1.6s，ω_n = ω_2·√(n(n²−1)/6)，ζ_n = ζ_2·((n−1)(2n+1)/5)^0.62
    const w0 = (Math.PI * 2) / 1.6;
    const z0 = 0.18;
    for (let n = 2; n <= 5; n++) {
      const w = w0 * Math.sqrt((n * (n * n - 1)) / 6);
      const z = z0 * (((n - 1) * (2 * n + 1)) / 5) ** 0.62;
      this._modes.push({
        k: n,
        w,
        z,
        x: 0,
        v: 0,
        ph: Math.random() * Math.PI * 2,
        weight: MODE_WEIGHTS[n - 2],
        next: t0 + Math.random() * 900,
      });
    }

    // 只有展开面板的高度随内容变化，由 ResizeObserver 异步回报；长条宽度固定，不随文字测量
    this._ro = new ResizeObserver((entries) => {
      for (const en of entries) {
        const box = en.borderBoxSize?.[0];
        this._m.x = box ? box.blockSize : en.contentRect.height;
      }
      this._layoutTargets();
    });
    this._ro.observe(this.xEl);

    this._last = performance.now();
    this._render();
    this._loop = this._tick.bind(this);
    this._raf = requestAnimationFrame(this._loop);
  }

  /** 当前弹簧尺寸，供外部展示或调试 */
  get size(): { w: number; h: number } {
    return { w: this.w.x, h: this.h.x };
  }

  /* ───────── DOM（一次建好，之后只改文字与显隐） ───────── */
  private _build(): void {
    const root = document.createElement("div");
    root.className = "di-root";
    root.dataset.theme = this.cfg.theme;
    root.innerHTML = `
      <div class="di-anchor" style="top:${Number(this.cfg.top) || 0}px">
        <div class="di-island" role="button" tabindex="0" aria-label="AI 空闲中" aria-expanded="false">
          <svg class="di-shape" aria-hidden="true">
            <path class="di-p-fill"/>
            <path class="di-p-ring"/>
          </svg>
          <div class="di-clip">
            <div class="di-layer di-idle"><span class="di-idle-mark">${icons.spark}</span></div>
            <div class="di-layer di-compact-layer" hidden>
              <div class="di-compact">
                <div class="di-c-in">
                  <span class="di-ico" data-c-ico></span>
                  <b class="di-title" data-c-title></b>
                  <span class="di-more" data-c-more hidden></span>
                  <span class="di-trail">
                    <span class="di-c-time" data-c-time hidden></span>
                    <span class="di-mini-ring" data-c-ring hidden></span>
                    <span class="di-wait-dot" data-c-wait hidden></span>
                  </span>
                </div>
              </div>
            </div>
            <div class="di-layer di-expanded">
              <div class="di-x">
                <div class="di-xhead">
                  <span class="di-ico di-ico-lg" data-x-ico></span>
                  <span class="di-xtext">
                    <b class="di-xtitle" data-x-title></b>
                    <i class="di-xdetail" data-x-detail hidden></i>
                  </span>
                  <span class="di-xmeta" data-x-meta>
                    <span class="di-wait-dot" data-x-wait hidden></span>
                    <span class="di-elapsed" data-elapsed></span>
                  </span>
                </div>
                <div class="di-actions" data-actions hidden></div>
              </div>
            </div>
          </div>
        </div>
      </div>`;
    this.cfg.container.appendChild(root);
    const q = <T extends Element>(s: string): T => root.querySelector(s) as T;
    this.root = root;
    this.el = q<HTMLDivElement>(".di-island");
    this._clipEl = q<HTMLDivElement>(".di-clip");
    this._compactLayer = q<HTMLDivElement>(".di-compact-layer");
    this._pFill = q<SVGPathElement>(".di-p-fill");
    this._pRing = q<SVGPathElement>(".di-p-ring");
    this.xEl = q<HTMLDivElement>(".di-x");
    this._cIco = q<HTMLElement>("[data-c-ico]");
    this._cTitle = q<HTMLElement>("[data-c-title]");
    this._cMore = q<HTMLElement>("[data-c-more]");
    this._indTime = q<HTMLElement>("[data-c-time]");
    this._indRing = q<HTMLElement>("[data-c-ring]");
    this._indWait = q<HTMLElement>("[data-c-wait]");
    this._xIco = q<HTMLElement>("[data-x-ico]");
    this._xTitle = q<HTMLElement>("[data-x-title]");
    this._xDetail = q<HTMLElement>("[data-x-detail]");
    this._xMeta = q<HTMLElement>("[data-x-meta]");
    this._xWait = q<HTMLElement>("[data-x-wait]");
    this._elEl = q<HTMLElement>("[data-elapsed]");
    this._xActions = q<HTMLElement>("[data-actions]");
    this._sizeViewport();
  }

  private _sizeViewport(): void {
    this._vw = window.innerWidth || 1024;
    this._xw = Math.min(this.cfg.expandedWidth, Math.max(280, this._vw - 24));
    this.xEl.style.setProperty("--xw", `${this._xw}px`);
  }

  private _bind(): void {
    this._onClick = (ev) => {
      const target = ev.target as Element | null;
      const actEl = target?.closest<HTMLElement>("[data-act]");
      if (actEl && this.el.contains(actEl)) {
        const primary = this._active()[0] || null;
        const action = primary?.actions?.[Number(actEl.dataset.act)];
        if (!primary || !action) return;
        try {
          action.onSelect?.(primary);
        } catch (e) {
          console.error(e);
        }
        this._post("island/action", {
          taskId: primary.id,
          actionId: action.id ?? Number(actEl.dataset.act),
        });
        return;
      }
      if (target?.closest(".di-btn")) return;
      // 桌面端悬停即展开，点按只给没有 hover 的触屏用
      if (!this._hover) this.toggle();
    };
    this._onEnter = (ev) => {
      if (ev.pointerType === "touch") return;
      this._hover = true;
      if (!this.expanded) {
        this.expanded = true;
        this._render();
      }
    };
    this._onLeave = (ev) => {
      if (ev.pointerType === "touch") return;
      // 内容节点被替换时可能误发 pointerleave；指针仍在气泡矩形内就不算离开
      const r = this.el.getBoundingClientRect();
      if (ev.clientX >= r.left && ev.clientX <= r.right && ev.clientY >= r.top && ev.clientY <= r.bottom) return;
      this._hover = false;
      if (!this.expanded || this._pinned) return;
      if (this.el.contains(document.activeElement)) return;
      this.expanded = false;
      this._render();
    };
    this._onKey = (ev) => {
      if (ev.key === "Escape" && this.expanded) {
        this.expanded = false;
        this._render();
        return;
      }
      if (ev.target !== this.el) return;
      if (ev.key === "Enter" || ev.key === " ") {
        ev.preventDefault();
        this.toggle();
      }
    };
    this._onFocus = () => {
      this._ringOn = this.el.matches(":focus-visible");
      if (this._ringOn) this._shapeKey = "";
    };
    this._onBlur = () => {
      this._ringOn = false;
    };
    this._onResize = () => {
      this._sizeViewport();
      this._layoutTargets();
    };
    this.el.addEventListener("click", this._onClick);
    this.el.addEventListener("pointerenter", this._onEnter as Listener);
    this.el.addEventListener("pointerleave", this._onLeave as Listener);
    this.el.addEventListener("keydown", this._onKey);
    this.el.addEventListener("focus", this._onFocus);
    this.el.addEventListener("blur", this._onBlur);
    window.addEventListener("resize", this._onResize);
  }

  /* ───────── 主题（"dark" 默认 / "light"） ───────── */
  setTheme(theme: Theme): this {
    this.cfg.theme = theme === "light" ? "light" : "dark";
    this.root.dataset.theme = this.cfg.theme;
    return this;
  }

  /* ───────── 类型注册（操作类型完全由使用者决定） ───────── */
  kind(name: string, def: KindDef): () => void {
    if (!name || !def) return () => {};
    this.kinds.set(name, def);
    this._render();
    return () => {
      if (this.kinds.get(name) === def) this.kinds.delete(name);
      this._render();
    };
  }

  private _icon(task: Task): string {
    const base = this.kinds.get("*") || {};
    const own = this.kinds.get(task.kind) || {};
    const ic = own.icon !== undefined ? own.icon : base.icon !== undefined ? base.icon : DEFAULT_KIND.icon;
    const out = typeof ic === "function" ? ic(task) : ic;
    return out || (DEFAULT_KIND.icon as string);
  }

  /* ───────── 状态注册（状态名与含义完全由使用者决定） ───────── */
  state(name: string, def: StateDef): () => void {
    if (!name || !def) return () => {};
    this.states.set(name, def);
    this._render();
    return () => {
      if (this.states.get(name) === def) this.states.delete(name);
      this._render();
    };
  }

  private _state(name: string): StateDef {
    return this.states.get(name) || this.states.get("*") || DEFAULT_STATE;
  }

  private _busy(name: string): boolean {
    const def = this._state(name);
    return def.busy ?? !def.terminal;
  }

  private _label(name: string, fallback = name): string {
    return this._state(name).label || fallback;
  }

  private _stateIcon(name: string, task: Task): string {
    const ic = this._state(name).icon;
    const out = typeof ic === "function" ? ic(task) : ic;
    return out || this._icon(task);
  }

  private _bowOf(name: string, expanded: boolean): number {
    const bow = this._state(name).bow;
    if (typeof bow === "function") return bow(expanded);
    if (typeof bow === "number") return bow;
    return expanded ? 1.3 : 0.8;
  }

  /* ───────── 任务（活动）生命周期 ───────── */
  start(input: TaskInput = {}): Task {
    const id = input.id != null ? String(input.id) : `t${++this._seq}`;
    if (this.tasks.has(id)) this.tasks.delete(id);
    const now = performance.now();
    const task: Task = {
      id,
      kind: input.kind || "task",
      title: input.title || "",
      detail: input.detail || "",
      status: input.status || "running",
      progress: input.progress == null ? null : clamp(Number(input.progress), 0, 1),
      priority: Number(input.priority || 0),
      actions: Array.isArray(input.actions) ? input.actions.slice() : null,
      autoExpand: !!input.autoExpand,
      startedAt: now,
      updatedAt: now,
      update: (patch) => this._update(task, patch),
      end: (result) => this._end(task, result),
      remove: () => this._drop(task),
      setProgress: (p) => this._update(task, { progress: p }),
    };
    this.tasks.set(id, task);
    if (this.settled) this._clearSettle();
    if (this._state(task.status).pin || task.autoExpand) {
      this.expanded = true;
      this._autoOpen = true;
    }
    this._render();
    return task;
  }

  get(id: string | number): Task | null {
    return this.tasks.get(String(id)) || null;
  }

  private _update(ref: Task | string | number, patch: TaskPatch = {}): void {
    const task = typeof ref === "object" ? this.tasks.get(ref.id) : this.tasks.get(String(ref));
    if (!task) return;
    if (patch.status !== undefined && this._state(patch.status).terminal) {
      this._end(task, patch as TaskResult);
      return;
    }
    let structural = false;
    if (patch.title !== undefined && patch.title !== task.title) {
      task.title = patch.title;
      structural = true;
    }
    if (patch.detail !== undefined && patch.detail !== task.detail) {
      task.detail = patch.detail;
      structural = true;
    }
    if (patch.kind !== undefined && patch.kind !== task.kind) {
      task.kind = patch.kind;
      structural = true;
    }
    if (patch.progress !== undefined) {
      const p = patch.progress == null ? null : clamp(Number(patch.progress), 0, 1);
      if ((p == null) !== (task.progress == null)) {
        task.progress = p;
        structural = true;
      } else task.progress = p;
    }
    if (patch.priority !== undefined) {
      task.priority = Number(patch.priority) || 0;
      structural = true;
    }
    if (patch.actions !== undefined) {
      task.actions = Array.isArray(patch.actions) ? patch.actions.slice() : null;
      structural = true;
    }
    if (patch.status !== undefined && patch.status !== task.status) {
      task.status = patch.status;
      if (this._state(task.status).pin) {
        this.expanded = true;
        this._autoOpen = true;
      }
      structural = true;
    }
    task.updatedAt = performance.now();
    if (!structural) {
      // 只是进度数值变化：直接写 CSS 变量，不动 DOM、不重排
      if (this.tasks.size === 1 && this._active()[0] === task) {
        this._syncProgress(task);
        return;
      }
      this._render();
      return;
    }
    this._render();
  }

  private _end(ref: Task | string | number, result: TaskResult = {}): void {
    const task = typeof ref === "object" ? this.tasks.get(ref.id) : this.tasks.get(String(ref));
    if (!task) return;
    const status = result.status || "success";
    const title = result.title !== undefined ? result.title : task.title;
    const detail = result.detail !== undefined ? result.detail : task.detail;
    const icon = this._stateIcon(status, task);
    this.tasks.delete(task.id);
    const now = performance.now();
    if (!this.tasks.size) {
      // 鼠标还停在气泡上就保持展开，不因状态切换突然缩小；触屏/键盘则回到结算条
      if (!this._hover) this.expanded = false;
      this._autoOpen = false;
      this.settled = { status, title, detail, icon, startedAt: task.startedAt, at: now };
      clearTimeout(this._settleTimer);
      const delay = result.duration ?? this.cfg.settleMs;
      this._settleTimer = setTimeout(() => {
        this._settleTimer = 0;
        this.settled = null;
        this._render();
      }, delay);
    }
    this._render();
  }

  private _drop(ref: Task | string | number): void {
    const task = typeof ref === "object" ? this.tasks.get(ref.id) : this.tasks.get(String(ref));
    if (!task) return;
    this.tasks.delete(task.id);
    if (!this.tasks.size) {
      this._autoOpen = false;
      if (!this._hover) this.expanded = false;
    }
    this._render();
  }

  private _clearSettle(): void {
    clearTimeout(this._settleTimer);
    this._settleTimer = 0;
    this.settled = null;
  }

  clear(): void {
    this.tasks.clear();
    this.expanded = false;
    this._autoOpen = false;
    this._clearSettle();
    this._render();
  }

  expand(v?: boolean): void {
    this.expanded = v === undefined ? true : !!v;
    this._autoOpen = false;
    this._render();
  }

  toggle(): void {
    this.expand(!this.expanded);
  }

  private _active(): Task[] {
    return [...this.tasks.values()].sort((a, b) => b.priority - a.priority || b.updatedAt - a.updatedAt);
  }

  /* ───────── 渲染（只改文字与弹簧目标，不读布局） ───────── */
  private _layoutTargets(): void {
    // 紧凑长条与结算条宽度固定（barWidth），标题超出用省略号，不随步骤标题忽宽忽窄
    const barW = Math.max(120, Math.min(this.cfg.barWidth, this._vw - 24));
    let W: number;
    let H: number;
    let R: number;
    if (this.expanded) {
      W = this._xw;
      H = Math.max(64, Math.ceil(this._m.x || 64));
      R = Math.min(this.cfg.expandedRadius, W / 2, H / 2);
    } else if (this._hasPrimary) {
      W = barW;
      H = this.cfg.compactHeight;
      R = this.cfg.compactRadius;
    } else if (this._hasSettled) {
      W = barW;
      H = this.cfg.settleHeight;
      R = this.cfg.compactRadius;
    } else {
      W = this.cfg.idleSize;
      H = this.cfg.idleSize;
      R = this.cfg.idleRadius;
    }
    this.w.t = W;
    this.h.t = H;
    this.r.t = R;
  }

  private _render(): void {
    const active = this._active();
    const primary = active[0] || null;
    const settled = !primary ? this.settled : null;
    this._hasPrimary = !!primary;
    this._hasSettled = !!settled;
    this._pinned = active.some((t) => this._state(t.status).pin || t.autoExpand);
    if (this._pinned) {
      this.expanded = true;
      this._autoOpen = true;
    } else if (this._autoOpen) {
      // 等待被解除且没有悬停时自动收回到紧凑态；悬停中则继续展开
      if (!this._hover) this.expanded = false;
      this._autoOpen = false;
    }
    // 状态驱动的形状情绪：幅度很轻，由状态定义决定，只用来区分从容 / 等待 / 失败
    if (primary) this.bow.t = this._bowOf(primary.status, this.expanded);
    else if (settled) this.bow.t = this._bowOf(settled.status, this.expanded);
    else this.bow.t = this.expanded ? 1.6 : 0;
    this.flow.t = primary && this._busy(primary.status) ? 1 : 0;

    if (primary) {
      this._paintBar(primary, active, null);
      this._paintX(primary, "active");
    } else if (settled) {
      this._paintBar(null, [], settled);
      this._paintX(settled, "settled");
    } else {
      this._paintX(null, "idle");
    }
    // 进行中与结算共用同一条长条和尾部槽位，状态切换只是换内容，不会叠字
    if (primary || settled) this._compactLayer.hidden = false;

    this.e.t = this.expanded ? 1 : 0;
    this.a.t = primary || settled ? 1 : 0;
    this.root.classList.toggle("di-open", this.expanded);
    this.el.setAttribute("aria-expanded", String(this.expanded));
    this.el.setAttribute(
      "aria-label",
      primary
        ? `AI 状态：${primary.title}，${this._label(primary.status, "进行中")}`
        : settled
          ? `AI 状态：${settled.title}，${this._label(settled.status)}`
          : "AI 空闲中"
    );
    this._layoutTargets();
    // 状态切换时给各模态一个速度脉冲，让轮廓以自身频率回弹几下再衰减，像被扰动后的液面
    const pulse = `${primary ? primary.id : ""}|${settled ? settled.status : ""}|${this.expanded ? 1 : 0}`;
    if (pulse !== this._pulseKey) {
      this._pulseKey = pulse;
      if ((primary || settled || this.expanded) && !this.reduced) {
        this._kick(0.2 + 0.1 * Math.abs(this.bow.t - this.bow.x), performance.now());
      }
    }
    this._emit();
  }

  private _setIcon(el: Element, markup: string): void {
    if (iconCache.get(el) === markup) return;
    iconCache.set(el, markup);
    el.innerHTML = markup;
  }

  /* 长条内容（进行中 / 结算共用；尾部槽位按状态在计时、完成/失败、等待圆点、进度环之间切换） */
  private _paintBar(primary: Task | null, active: Task[], settled: SettledInfo | null): void {
    let key: string;
    let icon: string;
    let title: string;
    let more = "";
    let waiting = false;
    let ring = false;
    let tail: string;
    if (primary) {
      const def = this._state(primary.status);
      waiting = !!def.dot;
      ring = !waiting && primary.progress != null && this._busy(primary.status);
      icon = this._stateIcon(primary.status, primary);
      key = `a|${[
        primary.id,
        primary.kind,
        primary.status,
        primary.title,
        primary.progress != null ? 1 : 0,
        waiting ? 1 : 0,
        ring ? 1 : 0,
        active.length,
        Math.round(primary.startedAt),
        icon,
      ].join("|")}`;
      title = primary.title;
      more = active.length > 1 ? `+${active.length - 1}` : "";
      tail = waiting || ring ? "" : fmtDur(Math.max(0, (performance.now() - primary.startedAt) / 1000));
    } else {
      const s = settled as SettledInfo;
      const label = this._label(s.status);
      key = `s|${s.status}|${s.title}|${s.detail}|${label}|${s.icon || ""}`;
      icon = s.icon || icons.spark;
      title = s.title || "";
      tail = label;
    }
    if (key !== this._cKey) {
      this._cKey = key;
      this._setIcon(this._cIco, icon);
      this._cTitle.textContent = title;
      this._cMore.hidden = !more;
      this._cMore.textContent = more;
      this._indWait.hidden = !waiting;
      this._indRing.hidden = !ring;
      this._indTime.hidden = waiting || ring;
      if (!waiting && !ring) this._indTime.textContent = tail;
    }
    if (primary) this._syncProgress(primary);
  }

  private _paintX(focus: Task | SettledInfo | null, view: "idle" | "active" | "settled"): void {
    let key: string;
    let icon: string;
    let title: string;
    let detail: string;
    let metaMode: "elapsed" | "result" | "none";
    let waiting: boolean;
    let actions: NonNullable<Task["actions"]>;
    let elapsed: string;
    if (view === "active") {
      const t = focus as Task;
      waiting = !!this._state(t.status).dot;
      icon = this._stateIcon(t.status, t);
      key = `a|${t.kind}|${t.title}|${t.detail}|${t.status}|${icon}|${waiting ? 1 : 0}`;
      title = t.title;
      detail = t.detail;
      metaMode = "elapsed";
      actions = t.actions || [];
      elapsed = fmtDur(Math.max(0, (performance.now() - t.startedAt) / 1000));
    } else if (view === "settled") {
      const s = focus as SettledInfo;
      const label = this._label(s.status);
      const dur = Math.max(0, (s.at - s.startedAt) / 1000);
      icon = s.icon || icons.spark;
      key = `s|${s.status}|${s.title}|${s.detail}|${label}|${icon}|${dur.toFixed(1)}`;
      title = s.title;
      detail = s.detail;
      metaMode = "result";
      waiting = false;
      actions = [];
      elapsed = `${label} · ${dur.toFixed(1)}s`;
    } else {
      key = "i";
      icon = icons.spark;
      title = "空闲中";
      detail = "等待 AI 接管桌面";
      metaMode = "none";
      waiting = false;
      actions = [];
      elapsed = "";
    }

    if (key !== this._xKey) {
      this._xKey = key;
      this._view = view;
      this._setIcon(this._xIco, icon);
      this._xTitle.textContent = title || "";
      this._xDetail.textContent = detail || "";
      this._xDetail.hidden = !detail;
      this._xMeta.hidden = metaMode === "none";
      this._xWait.hidden = !waiting;
      this._elEl.textContent = elapsed;
    }

    const actSig = actions.map((a) => `${a.label || ""}|${a.tone || ""}`).join(",");
    if (actSig !== this._actSig) {
      this._actSig = actSig;
      this._xActions.hidden = !actions.length;
      this._xActions.innerHTML = actions
        .map(
          (a, i) =>
            `<button type="button" class="di-btn${a.tone ? ` di-btn-${esc(a.tone)}` : ""}" data-act="${i}">${esc(a.label)}</button>`
        )
        .join("");
    }
  }

  private _syncProgress(task: Task): void {
    if (this._indRing.hidden || task.progress == null) return;
    this._indRing.style.setProperty("--p", task.progress.toFixed(3));
  }

  /* 从根作用域向下广播：根上的监听者与任意层级的插件都能收到 */
  private _post(name: string, payload: unknown): void {
    if (!this._ctx) return;
    try {
      (this._ctx.root || this._ctx).broadcast(name, payload);
    } catch (e) {
      console.error(e);
    }
  }

  private _emit(): void {
    this._post("island/change", this.snapshot());
  }

  snapshot(): Snapshot {
    const active = this._active();
    const p = active[0] || null;
    const phase: Phase = this.expanded ? "expanded" : p ? "compact" : this.settled ? "settled" : "idle";
    return {
      phase,
      state: p ? p.status : this.settled ? this.settled.status : "idle",
      expanded: this.expanded,
      primary: p ? { id: p.id, kind: p.kind, title: p.title, status: p.status, progress: p.progress } : null,
      active: active.map((t) => ({ id: t.id, kind: t.kind, title: t.title, status: t.status, priority: t.priority })),
      settled: this.settled ? { status: this.settled.status, title: this.settled.title } : null,
      size: { w: Math.round(this.w.x), h: Math.round(this.h.x) },
    };
  }

  /* ───────── 轮廓形变：每条边 4 段 + 四个弯角，全部用三次贝塞尔逐帧重算 ─────────
   * 液态贝塞尔：法向位移不是逐点随机噪声，而是边界上的低阶傅里叶模态叠加
   *   u(s,t) = Σ_{n=2..5} x_n(t)·cos(2π·n·s + φ_n)    （s 为沿轮廓顺时针的归一化弧长）
   * 每个模态是一个带黏性阻尼的谐振子 x'' = −ω_n²x − 2ζ_nω_n x'，由随机速度脉冲激励；
   * 频率比 ω_n ∝ √(n(n²−1)) 来自 Rayleigh 二维液滴色散关系（n=2 为四极基频模），
   * 阻尼比按 Lamb 的 Γ_n ∝ (n−1)(2n+1) 缩放，所以低阶慢而大、高阶快而小且衰减更快，
   * 不同频率叠加成非重复的流动波纹；n≥2 模态沿周长均值为零，面积一阶不变。
   * 每条边 3 个内部节点 + 2 个端点、4 段曲线在节点处切线沿边保持 C1 连续；节点的沿边位置
   * 与控制柄张力另做小幅随机游走，打破完全对称；四个弯角的横纵控制柄长度取自同一模态场
   * 在弯角处的取值，所以边角与边一起胖瘦起伏。reduced-motion 下模态不激励、保持静止。
   * 弯角控制柄基准 c = 0.552 → 0.622 随展开度插值；bowT / bowS 是情绪弯曲量（像素）。
   */
  private _reroll(i: number, now: number): void {
    const d = this._dyn[i];
    const k = i % 3;
    d.pt = k === 0 ? 0.18 + Math.random() * 0.14 : k === 1 ? 0.42 + Math.random() * 0.16 : 0.68 + Math.random() * 0.14;
    d.rt = Math.random() * 2 - 1;
    d.next = now + 550 + Math.random() * 1100;
  }

  /* 给每个模态一个速度脉冲；幅度单位为像素，实际振幅 = v/ω */
  private _kick(strength: number, now: number): void {
    if (this.reduced) return;
    for (const m of this._modes) {
      m.v += m.w * m.weight * strength * (Math.random() * 2 - 1);
      m.next = now + ((0.7 + Math.random() * 1.3) * Math.PI * 2) / m.w;
    }
  }

  /* 归一化周长 s ∈ [0,1) 处的法向位移（像素，正为向外） */
  private _u(s: number): number {
    let u = 0;
    for (const m of this._modes) u += m.x * Math.cos(Math.PI * 2 * m.k * s + m.ph);
    return u;
  }

  private _shapeD(
    w: number,
    h: number,
    r: number,
    e: number,
    vw: number,
    vh: number,
    bowT: number,
    bowS: number,
    inset: number
  ): string {
    const x0 = inset;
    const y0 = inset;
    const W = Math.max(2, w - 2 * inset);
    const H = Math.max(2, h - 2 * inset);
    const R = clamp(r - inset, 0.5, Math.min(W, H) / 2);
    const xR = x0 + W;
    const yB = y0 + H;
    const edgeW = Math.max(0, W - 2 * R);
    const sideH = Math.max(0, H - 2 * R);
    const c = 0.5522847498 + 0.07 * clamp(e, 0, 1);
    const hx = R * Math.min(0.9, c * (1 + clamp(Math.abs(vw) * 0.008, 0, 0.26)));
    const hy = R * Math.min(0.9, c * (1 + clamp(Math.abs(vh) * 0.008, 0, 0.26)));
    const pinchT = clamp(Math.abs(vw) * 0.012, 0, 1.2) * Math.min(1, W / 120);
    const pinchS = clamp(Math.abs(vh) * 0.016, 0, 1.4) * Math.min(1, sideH / 24, H / 60);
    const bT = bowT - pinchT;
    const bS = bowS - pinchS;
    const oT = Math.max(0, bT);
    const oS = Math.max(0, bS);

    // 液态节点：dw 是随机权重，0 时退化为端点内收、内部节点均匀鼓起的规整圆角矩形
    const dw = this._dynW;
    const D = this._dyn;
    const kEdge = 1.2;
    const exL = x0 + R;
    const exR = xR - R;
    const eyT = y0 + R;
    const eyB = yB - R;
    const f = (n: number): string => n.toFixed(2);

    // 一条边：4 段三次贝塞尔，节点切线沿边（水平或垂直），C1 连续；内部节点各自独立起伏 + 行波
    const chain = (
      edge: number,
      sx: number,
      sy: number,
      ux: number,
      uy: number,
      nx: number,
      ny: number,
      L: number,
      base: number,
      scale: number
    ): string => {
      const n0 = edge * 3;
      const d0 = D[n0];
      const d1 = D[n0 + 1];
      const d2 = D[n0 + 2];
      const ts = [0, 0.25 + (d0.p - 0.25) * dw, 0.5 + (d1.p - 0.5) * dw, 0.75 + (d2.p - 0.75) * dw, 1];
      const px = [0, 0, 0, 0, 0];
      const py = [0, 0, 0, 0, 0];
      for (let i = 0; i < 5; i++) {
        let lat: number;
        if (i === 0 || i === 4) lat = -Math.max(0, base);
        else {
          // 法向位移取模态场在归一化周长 s 处的值（边 0..3 顺时针各占 1/4 周长）
          lat = kEdge * base + this._u((edge + ts[i]) / 4) * scale;
        }
        px[i] = sx + ux * ts[i] * L + nx * lat;
        py[i] = sy + uy * ts[i] * L + ny * lat;
      }
      // 内部节点的控制柄长度随自身随机量伸缩，让曲率沿边不均匀
      const ten = [1, 1 + 0.18 * d0.r, 1 + 0.18 * d1.r, 1 + 0.18 * d2.r, 1];
      let out = "";
      for (let i = 0; i < 4; i++) {
        const h = ((ts[i + 1] - ts[i]) * L) / 3;
        out += `C${f(px[i] + ux * h * ten[i])} ${f(py[i] + uy * h * ten[i])} ${f(px[i + 1] - ux * h * ten[i + 1])} ${f(py[i + 1] - uy * h * ten[i + 1])} ${f(px[i + 1])} ${f(py[i + 1])}`;
      }
      return out;
    };
    // 四个弯角的横 / 纵控制柄长度取自模态场在弯角处的值，边角随液面一起胖瘦起伏
    const ch = (corner: number, axis: number, len: number): number => {
      const s = (corner + 1) / 4 + (axis === 0 ? 0.012 : -0.012);
      return len * clamp(1 + 0.06 * this._u(s), 0.8, 1.2);
    };
    const hxTR = ch(0, 0, hx);
    const hyTR = ch(0, 1, hy);
    const hxBR = ch(1, 0, hx);
    const hyBR = ch(1, 1, hy);
    const hxBL = ch(2, 0, hx);
    const hyBL = ch(2, 1, hy);
    const hxTL = ch(3, 0, hx);
    const hyTL = ch(3, 1, hy);
    return (
      `M${f(exL)} ${f(y0 + oT)}` +
      // 上边（左 → 右）
      chain(0, exL, y0, 1, 0, 0, -1, edgeW, bT, 1) +
      // 右上弯角
      `C${f(exR + hxTR)} ${f(y0 + oT)} ${f(xR - oS)} ${f(eyT - hyTR)} ${f(xR - oS)} ${f(eyT)}` +
      // 右边（上 → 下）
      chain(1, xR, eyT, 0, 1, 1, 0, sideH, bS, 0.7) +
      // 右下弯角
      `C${f(xR - oS)} ${f(eyB + hyBR)} ${f(exR + hxBR)} ${f(yB - oT)} ${f(exR)} ${f(yB - oT)}` +
      // 下边（右 → 左）
      chain(2, exR, yB, -1, 0, 0, 1, edgeW, bT, 1) +
      // 左下弯角
      `C${f(exL - hxBL)} ${f(yB - oT)} ${f(x0 + oS)} ${f(eyB + hyBL)} ${f(x0 + oS)} ${f(eyB)}` +
      // 左边（下 → 上）
      chain(3, x0, eyB, 0, -1, -1, 0, sideH, bS, 0.7) +
      // 左上弯角
      `C${f(x0 + oS)} ${f(eyT - hyTL)} ${f(exL - hxTL)} ${f(y0 + oT)} ${f(exL)} ${f(y0 + oT)}Z`
    );
  }

  private _paintShape(
    w: number,
    h: number,
    r: number,
    e: number,
    vw: number,
    vh: number,
    bowT: number,
    bowS: number
  ): void {
    const d = this._shapeD(w, h, r, e, vw, vh, bowT, bowS, 0);
    if (d === this._shapeKey) return;
    this._shapeKey = d;
    this._pFill.setAttribute("d", d);
    // 描边只在键盘焦点下可见，未聚焦时不生成第二条路径
    if (this._ringOn) this._pRing.setAttribute("d", this._shapeD(w, h, r, e, vw, vh, bowT, bowS, 1.5));
    this._clipEl.style.clipPath = `path("${d}")`;
  }

  /* ───────── 帧循环（只写样式，不读布局、不查 DOM） ───────── */
  _tick(now: number): void {
    const dt = clamp((now - this._last) / 1000, 0, 0.05);
    this._last = now;

    for (const sp of this._springs) sp.step(dt);

    const w = Math.max(24, this.w.x);
    const h = Math.max(24, this.h.x);
    const rad = clamp(this.r.x, 0, Math.min(w, h) / 2);
    const e = clamp(this.e.x, 0, 1);
    const a = clamp(this.a.x, 0, 1);
    // 形变时沿宽高做极小挤压（约 ±1%）；reduced-motion 下关掉，形变本身保持丝滑
    let hv = 0;
    let wv = 0;
    if (!this.reduced) {
      hv = clamp((this.h.v / Math.max(h, 1)) * 0.07, -0.03, 0.03);
      wv = clamp((this.w.v / Math.max(w, 1)) * 0.055, -0.02, 0.02);
    }
    const sx = 1 + wv - hv * 0.5;
    const sy = 1 + hv * 0.5;

    // 动态贝塞尔权重：加载中最强，其余情绪形变也带一点有机偏移；权重归零后停止随机游走
    const dw = this.reduced ? 0 : Math.max(clamp(this.flow.x, 0, 1), Math.min(1, Math.abs(this.bow.x) / 1.4));
    if (dw > 0.002 && dt > 0) {
      const k = 1 - Math.exp(-dt * 3.2);
      for (let i = 0; i < 12; i++) {
        const d = this._dyn[i];
        if (now >= d.next) this._reroll(i, now);
        d.p += (d.pt - d.p) * k;
        d.r += (d.rt - d.r) * k;
      }
    }
    this._dynW = dw;

    // 液态模态：随机脉冲激励 + 阻尼谐振子积分；活跃度归零后只衰减不再激励，最终回到规整轮廓
    if (!this.reduced && dt > 0) {
      const ampPx = (0.5 + 0.2 * e) * dw;
      for (const m of this._modes) {
        if (dw > 0.02 && now >= m.next) {
          m.v += m.w * ampPx * m.weight * (0.45 + 0.55 * Math.random()) * (Math.random() < 0.5 ? -1 : 1);
          m.next = now + ((0.7 + Math.random() * 1.3) * Math.PI * 2) / m.w;
        }
        m.v += (-m.w * m.w * m.x - 2 * m.z * m.w * m.v) * dt;
        m.x = clamp(m.x + m.v * dt, -1.2, 1.2);
        if (!Number.isFinite(m.x) || !Number.isFinite(m.v)) {
          m.x = 0;
          m.v = 0;
        }
      }
    }

    const el = this.el;
    const ws = `${w.toFixed(2)}px`;
    if (ws !== this._stW) {
      this._stW = ws;
      el.style.width = ws;
    }
    const hs = `${h.toFixed(2)}px`;
    if (hs !== this._stH) {
      this._stH = hs;
      el.style.height = hs;
    }
    this._paintShape(w, h, rad, e, this.w.v, this.h.v, this.bow.x, this.bow.x);
    const es = e.toFixed(3);
    if (es !== this._stE) {
      this._stE = es;
      el.style.setProperty("--e", es);
    }
    const as = a.toFixed(3);
    if (as !== this._stA) {
      this._stA = as;
      el.style.setProperty("--a", as);
    }
    const tr = `scale(${sx.toFixed(4)}, ${sy.toFixed(4)})`;
    if (tr !== this._stT) {
      this._stT = tr;
      el.style.transform = tr;
    }

    // 计时文本：展开面板与紧凑长条共用 200ms 节拍，只在计时槽可见时更新
    if (now - this._elapsedAt > 200) {
      this._elapsedAt = now;
      const p = this._active()[0];
      if (p && this.expanded && this._view === "active") {
        this._elEl.textContent = fmtDur(Math.max(0, (now - p.startedAt) / 1000));
      }
      if (p && this._hasPrimary && !this._indTime.hidden) {
        this._indTime.textContent = fmtDur(Math.max(0, (now - p.startedAt) / 1000));
      }
    }

    this._raf = requestAnimationFrame(this._loop);
  }

  destroy(): void {
    cancelAnimationFrame(this._raf);
    clearTimeout(this._settleTimer);
    this._ro.disconnect();
    this.el.removeEventListener("click", this._onClick);
    this.el.removeEventListener("pointerenter", this._onEnter as Listener);
    this.el.removeEventListener("pointerleave", this._onLeave as Listener);
    this.el.removeEventListener("keydown", this._onKey);
    this.el.removeEventListener("focus", this._onFocus);
    this.el.removeEventListener("blur", this._onBlur);
    window.removeEventListener("resize", this._onResize);
    this.root.remove();
    this.tasks.clear();
    this._ctx = null;
  }
}

export function createIsland(config?: IslandConfig): Island {
  return new Island(config);
}

export function islandPlugin(ctx: Context, config?: IslandConfig): Island {
  const island = createIsland(config || {});
  island._ctx = ctx;
  ctx.provide("island", island);
  ctx.effect(() => () => island.destroy());
  ctx.emit("island/ready", island);
  return island;
}

export function createApp(config: IslandConfig = {}): Context {
  const ctx = new Context();
  ctx.plugin(islandPlugin, config);
  return ctx;
}
