/** 主题：默认暗色气泡，`light` 为亮色纸面气泡 */
export type Theme = "dark" | "light";

/** 显示形态（与语义状态正交） */
export type Phase = "idle" | "compact" | "expanded" | "settled";

/** 语义状态：`idle` 或当前任务/结算的状态名（内建 running / waiting / success / error，其余由使用方注册） */
export type SemanticState = "idle" | (string & {});

/** 任务状态名由使用方决定；内建 running / waiting / success / error */
export type TaskStatus = string;

/** 任务结束状态名；内建 success / error */
export type EndStatus = string;

/** 状态定义：状态名由使用方决定，这里只描述它如何呈现、是否固定展开、是否终态 */
export interface StateDef {
  /** 尾部槽位、结算条与无障碍文案 */
  label?: string;
  /** 结算条与展开面板图标；缺省沿用任务 kind 的图标 */
  icon?: string | ((task: Task) => string);
  /** 终态：update({ status }) 进入后立即结算 */
  terminal?: boolean;
  /** 固定展开，指针移开也不收起 */
  pin?: boolean;
  /** 尾部槽位显示等待圆点，让位给计时 */
  dot?: boolean;
  /** 活跃态（缺省为非终态）：驱动加载起伏与进度环 */
  busy?: boolean;
  /** 形状情绪（bow 弹簧目标），可随展开与否取值 */
  bow?: number | ((expanded: boolean) => number);
}

export type Tone = "primary" | "danger" | string;

export interface TaskAction {
  id?: string | number;
  label: string;
  tone?: Tone;
  onSelect?: (task: Task) => void;
}

export interface TaskInput {
  id?: string | number;
  kind?: string;
  title?: string;
  detail?: string;
  status?: TaskStatus;
  progress?: number | null;
  priority?: number;
  actions?: TaskAction[] | null;
  autoExpand?: boolean;
}

export interface TaskPatch {
  kind?: string;
  title?: string;
  detail?: string;
  status?: TaskStatus | EndStatus;
  progress?: number | null;
  priority?: number;
  actions?: TaskAction[] | null;
}

export interface TaskResult {
  status?: EndStatus;
  title?: string;
  detail?: string;
  /** 结算条停留时间（毫秒），默认取 `settleMs` */
  duration?: number;
}

export interface Task {
  readonly id: string;
  kind: string;
  title: string;
  detail: string;
  status: TaskStatus;
  progress: number | null;
  priority: number;
  actions: TaskAction[] | null;
  autoExpand: boolean;
  startedAt: number;
  updatedAt: number;
  update(patch: TaskPatch): void;
  end(result?: TaskResult): void;
  remove(): void;
  setProgress(progress: number | null): void;
}

export interface KindDef {
  icon?: string | ((task: Task) => string);
}

export interface IslandConfig {
  /** 挂载容器，默认 `document.body` */
  container?: HTMLElement | null;
  /** 距视口顶部距离（px），默认 16 */
  top?: number;
  theme?: Theme;
  /** 紧凑长条与结算条的固定宽度（px），默认 224 */
  barWidth?: number;
  compactHeight?: number;
  settleHeight?: number;
  idleSize?: number;
  expandedWidth?: number;
  compactRadius?: number;
  expandedRadius?: number;
  idleRadius?: number;
  /** 结算条停留时间（毫秒），默认 2400 */
  settleMs?: number;
  /** 是否减少动效；默认跟随 `prefers-reduced-motion` */
  reduced?: boolean;
}

export interface SettledInfo {
  status: EndStatus;
  title: string;
  detail: string;
  /** 结算图标（结束时按状态定义解析，缺省为任务 kind 图标） */
  icon?: string;
  startedAt: number;
  at: number;
}

export interface Snapshot {
  phase: Phase;
  state: SemanticState;
  expanded: boolean;
  primary: {
    id: string;
    kind: string;
    title: string;
    status: TaskStatus;
    progress: number | null;
  } | null;
  active: {
    id: string;
    kind: string;
    title: string;
    status: TaskStatus;
    priority: number;
  }[];
  settled: { status: EndStatus; title: string } | null;
  size: { w: number; h: number };
}

export interface IslandReadyEvent {
  island: import("./island").Island;
}

export interface IslandActionEvent {
  taskId: string;
  actionId: string | number;
}

export interface IslandEventMap {
  "island/ready": IslandReadyEvent;
  "island/change": Snapshot;
  "island/action": IslandActionEvent;
}
