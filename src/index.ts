/* 库入口：聚合导出内核、弹簧、组件与类型 */

export type { Disposer, Listener, Plugin, PluginSpec } from "./context";
export { Context } from "./context";
export type { IconName } from "./island";
export { createApp, createIsland, Island, iconNames, icons, islandPlugin } from "./island";
export { clamp, pad2, Spring } from "./spring";
export type {
  EndStatus,
  IslandActionEvent,
  IslandConfig,
  IslandEventMap,
  IslandReadyEvent,
  KindDef,
  Phase,
  SemanticState,
  SettledInfo,
  Snapshot,
  StateDef,
  Task,
  TaskAction,
  TaskInput,
  TaskPatch,
  TaskResult,
  TaskStatus,
  Theme,
  Tone,
} from "./types";
