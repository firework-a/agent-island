/* 时空可组合内核（Cordis 风格，精简版）
 * 空间：Context 原型链构成作用域树，provide 的服务沿链可见，on 的监听向上冒泡、broadcast 向下广播
 * 时间：effect / on / plugin 全部绑定生命周期，父作用域 dispose 时子作用域与其副作用自动回收
 */

export type Disposer = () => void;
export type Listener = (...args: any[]) => void;

export interface PluginSpec {
  name?: string;
  inject?: string[];
  apply(ctx: Context, config?: any): void | Promise<void>;
}

export type Plugin = ((ctx: Context, config?: any) => void | Promise<void>) | PluginSpec;

interface Pending {
  spec: Plugin;
  config: any;
}

export class Context {
  [service: string]: any;

  private _disposables = new Set<Disposer>();
  private _children = new Set<Context>();
  private _listeners = new Map<string, Set<Listener>>();
  private _pending: Pending | null = null;

  constructor(parent?: Context) {
    if (parent) {
      Object.setPrototypeOf(this, parent);
      parent._children.add(this);
    }
  }

  get root(): Context {
    let c: Context = this;
    while (Object.getPrototypeOf(c) !== Context.prototype && Object.getPrototypeOf(c) !== null) {
      c = Object.getPrototypeOf(c) as Context;
    }
    return c;
  }

  /** 注册副作用：setup 立即执行，返回的清理函数在作用域销毁时调用 */
  effect(setup: () => Disposer | undefined): Disposer {
    let dispose: Disposer | null = typeof setup === "function" ? (setup() ?? null) : null;
    if (typeof dispose !== "function") dispose = null;
    const runner: Disposer = () => {
      if (!dispose) return;
      const d = dispose;
      dispose = null;
      try {
        d();
      } catch (e) {
        console.error("[agent-island] dispose", e);
      }
    };
    this._disposables.add(runner);
    return () => {
      if (this._disposables.delete(runner)) runner();
    };
  }

  /** 监听事件：向上冒泡；返回取消函数，随作用域自动回收 */
  on(name: string, listener: Listener): Disposer {
    let set = this._listeners.get(name);
    if (!set) {
      set = new Set();
      this._listeners.set(name, set);
    }
    set.add(listener);
    return this.effect(() => () => {
      set.delete(listener);
    });
  }

  emit(name: string, ...args: any[]): void {
    for (let c: Context | null = this; c && c !== Context.prototype; c = Object.getPrototypeOf(c) as Context | null) {
      const set = c._listeners.get(name);
      if (!set) continue;
      for (const fn of [...set]) {
        try {
          fn(...args);
        } catch (e) {
          console.error(e);
        }
      }
    }
  }

  /** 向下广播：自身与全部后代作用域 */
  broadcast(name: string, ...args: any[]): void {
    const visit = (c: Context): void => {
      const set = c._listeners.get(name);
      if (set) {
        for (const fn of [...set]) {
          try {
            fn(...args);
          } catch (e) {
            console.error(e);
          }
        }
      }
      for (const ch of c._children) visit(ch);
    };
    visit(this);
  }

  /** 提供服务：挂到根作用域，所有上下文沿原型链可见；销毁时撤回 */
  provide(name: string, value: unknown): Disposer {
    const root = this.root;
    root[name] = value;
    this._flush(root);
    return this.effect(() => () => {
      if (root[name] === value) delete root[name];
    });
  }

  /** 挂载插件：function(ctx, config) 或 { inject?, apply(ctx, config) } */
  plugin(spec: Plugin, config?: any): Context {
    const child = new Context(this);
    const need = (spec && typeof spec !== "function" && spec.inject) || [];
    if (need.length && need.some((k) => !(k in child))) {
      child._pending = { spec, config };
    } else {
      child._start(spec, config);
    }
    return child;
  }

  private _start(spec: Plugin, config: any): void {
    const apply = typeof spec === "function" ? spec : spec?.apply;
    if (typeof apply !== "function") {
      console.warn("[agent-island] 无效插件", spec);
      return;
    }
    try {
      const out = apply.call(spec, this, config);
      if (out && typeof out.then === "function") {
        out.catch((e) => {
          console.error(e);
          this.dispose();
        });
      }
    } catch (e) {
      console.error("[agent-island] 插件执行失败", e);
      this.dispose();
    }
  }

  private _flush(root: Context): void {
    const visit = (c: Context): void => {
      if (c._pending) {
        const need = (c._pending.spec && typeof c._pending.spec !== "function" && c._pending.spec.inject) || [];
        if (need.every((k) => k in c)) {
          const p = c._pending;
          c._pending = null;
          c._start(p.spec, p.config);
        }
      }
      for (const ch of [...c._children]) visit(ch);
    };
    visit(root);
  }

  dispose(): void {
    for (const ch of [...this._children]) ch.dispose();
    const list = [...this._disposables].reverse();
    this._disposables.clear();
    for (const d of list) {
      try {
        d();
      } catch (e) {
        console.error("[agent-island] dispose", e);
      }
    }
    const parent = Object.getPrototypeOf(this) as Context | null;
    if (parent?._children) parent._children.delete(this);
  }
}
