# Agent Island

显示「AI 正在做什么」的桌面状态气泡组件。TypeScript 编写、零运行时依赖，提供 ESM 与 UMD 构建产物、类型声明、单元测试与 CI。

核心不认识任何操作类型：`deploy`、`search`、`approve` 这些名字全部由使用者在自己的插件里通过 `kind()` 注册；状态名同样开放，`running` / `waiting` / `success` / `error` 只是内建默认，使用者用 `state()` 定义自己的状态及其呈现；排队与生命周期由组件运行时组合，形变交给弹簧与每帧重算的轮廓路径。视觉是一枚悬浮的气泡：空闲时是圆气泡，工作时光滑摊开成长条或一小块状态面板。默认暗色气泡，也支持亮色的纸面气泡（`theme: "light"` / `setTheme()`）。

![Agent Island 紧凑长条：规划任务 · 0.7s](docs/assets/pop_1.png)

## 目录结构

```
src/
  index.ts          库入口：聚合导出 API 与类型
  island.ts         气泡运行时：任务表、kind 注册表、轮廓形变、内容渲染、事件
  island.css        组件样式（全部 .di- 前缀，不与宿主页面冲突）
  context.ts        迷你 Cordis 内核：Context 作用域、effect 生命周期、plugin / inject
  spring.ts         半隐式欧拉弹簧与数学工具
  types.ts          公开类型
  agent-plugin.ts   示例插件：8 种操作类型 + 运行时注册 inspect + 演示剧本
  demo.ts/demo.css  演示页逻辑，只通过公开 API 与组件交互
  env.d.ts          *.css 模块声明
tests/              Vitest + jsdom 单元测试
index.html          演示页入口（Vite dev 直接加载 src/demo.ts）
vite.config.ts      Vite 库模式 + Vitest 配置
tsconfig*.json      类型检查 / 声明输出配置
biome.json          Biome 格式与 lint 配置
.github/workflows/  CI：typecheck、lint、test、build
```

## 快速接入

按源码或本地构建产物接入即可。

### 源码方式（TypeScript / ESM）

把 `src/` 复制到你的项目，或在本仓库里直接相对路径导入（无运行时依赖，样式由 `island.ts` 自行引入，交给 Vite 等打包器处理）：

```ts
import { createApp, icons, type Island } from "./src/index";

const app = createApp({ top: 16, theme: "dark", settleMs: 2600 }); // 等价于 Context + islandPlugin
const island = app.island as Island;
// island.setTheme("light");                  // 亮色纸面气泡，默认为 "dark"

// 1. 操作类型由你定义：只需要一个图标
island.kind("deploy", { icon: icons.bolt });
island.kind("*", { icon: icons.spark });     // 未注册类型的兜底

// 2. 启动 / 更新 / 结束
const task = island.start({
  kind: "deploy",
  title: "部署到生产环境",
  detail: "3 个服务 · 滚动发布",
  actions: [{ id: "logs", label: "查看日志", onSelect: (t) => {} }],
});
task.setProgress(0.6);                       // 只写 CSS 变量，不重建 DOM
task.update({ detail: "已完成 2/3 个服务" });
task.end({ status: "success", title: "部署完成" });
```

### 本地构建产物（ESM / UMD）

先执行 `npm run build`，再引用本地的 `dist/` 产物：

```ts
import { createApp, icons } from "./dist/agent-island.js";
import "./dist/agent-island.css";
```

```html
<link rel="stylesheet" href="./dist/agent-island.css" />
<script src="./dist/agent-island.umd.cjs"></script>
<script>
  const { createApp, icons } = AgentIsland;
  const island = createApp({ top: 16 }).island;
  island.kind("deploy", { icon: icons.bolt });
</script>
```

## 时空可组合

`Context` 用原型链构成作用域树：`provide` 的服务挂到根上沿链可见；`on` 的监听向上冒泡，`broadcast` 向下广播；`effect(setup)` 返回的清理函数绑定生命周期，父作用域 `dispose()` 时子作用域与所有副作用自动回收。

```ts
import { Context, icons, islandPlugin } from "./src/index";

const app = new Context();

// 先挂插件：inject 未满足时会挂起，等 island 服务 provide 后自动执行；否则卸载即清理
app.plugin({
  name: "my-agent",
  inject: ["island"],
  apply(ctx) {
    ctx.effect(() => ctx.island.kind("search", { icon: icons.search }));
    ctx.effect(() => ctx.on("island/change", (snap) => console.log(snap.phase, snap.primary)));
  },
});

app.plugin(islandPlugin, { top: 16 });
// app.dispose() 会移除 DOM、注销全部 kind、清空监听
```

## island 服务 API

| 方法 | 说明 |
| --- | --- |
| `kind(name, def)` | 注册类型，返回注销函数。`def`: `{ icon }`（SVG 字符串或函数），其余留空即默认。`kind("*", def)` 全局兜底 |
| `state(name, def)` | 注册状态，返回注销函数。`def`: `{ label, icon, terminal, pin, dot, busy, bow }`，见下方「状态机」。`state("*", def)` 未注册状态的兜底；可覆盖内建 `running` / `waiting` / `success` / `error` |
| `start(input)` | 启动任务，返回句柄 `{ id, update, setProgress, end, remove }`。`input`: `kind`、`title`、`detail`、`status`（任意状态名，默认 `running`）、`progress`、`priority`、`actions`、`autoExpand` |
| `update(id, patch)` / `end(id, result)` | 也可通过句柄调用；`update({ status })` 进入 `terminal` 状态时立即结算；`end({ status, title, detail, duration })`，`status` 默认 `success` |
| `expand(v)` / `toggle()` | 展开或收起。桌面端鼠标悬停气泡即展开（空闲圆气泡悬停也会展开成「空闲中」面板）、移开才收起，悬停期间任务状态切换始终保持展开；`pin` 状态自动展开并保持展开；触屏点按切换；键盘 `Enter` / `Space` 切换、`Esc` 收起 |
| `setTheme(theme)` | 切换主题：`"dark"`（默认）或 `"light"` |
| `clear()` | 清空全部任务 |
| `get(id)` | 取任务句柄（已结束返回 `null`） |
| `snapshot()` | 当前 `{ phase, state, expanded, primary, active, settled, size }`：`phase` 是显示形态（`idle` / `compact` / `expanded` / `settled`），`state` 是语义状态（`idle` 或当前任务 / 结算的状态名） |

`actions`: `[{ id, label, tone: "primary" | "danger", onSelect(task) }]`，渲染为展开态底部的按钮。

### 状态机

状态名与含义完全由使用方决定。`state(name, def)` 只描述一个状态如何呈现、是否固定展开、是否终态，组件运行时按定义驱动尾部槽位、展开面板、无障碍文案与形状情绪，不认识具体状态名：

| 字段 | 说明 |
| --- | --- |
| `label` | 尾部槽位、结算条与无障碍文案；缺省为状态名 |
| `icon` | 结算条与展开面板图标（SVG 字符串或 `(task) => string`）；缺省沿用任务 `kind` 的图标 |
| `terminal` | 终态：`update({ status })` 进入后立即结算，`end({ status })` 同样可指定任意终态名 |
| `pin` | 固定展开，指针移开也不收起；离开该状态且未悬停时自动收回 |
| `dot` | 尾部槽位显示等待圆点，让位给计时 |
| `busy` | 活跃态（缺省为非终态）：驱动加载起伏与进度环；进度环还要求任务有 `progress` |
| `bow` | 形状情绪（`bow` 弹簧目标），数值或 `(expanded) => number`；缺省展开 `1.3` / 紧凑 `0.8` |

内建默认：`running`（活跃，文案「进行中」）、`waiting`（`pin` + `dot`，非活跃，文案「等待确认」）、`success` / `error`（终态，文案「完成」/「失败」，图标对勾 / 叉）。未注册的状态按默认活跃态呈现，`state("*", def)` 可统一兜底。

```ts
island.state("blocked", { label: "已阻塞", pin: true, dot: true, busy: false, bow: -1.5 });
island.state("cancelled", { label: "已取消", icon: icons.cross, terminal: true, bow: -0.9 });

const task = island.start({ kind: "deploy", status: "blocked", title: "等待外部服务" });
task.update({ status: "running" });                 // 解除阻塞，自动收回紧凑态
task.update({ status: "cancelled", title: "部署已取消" }); // terminal 状态直接结算
```

- **语义状态** `state`：`idle`（无任务）或当前任务 / 结算的状态名；主任务 `update({ status })` 可在任意状态间切换，进入 `pin` 状态自动展开并保持，离开且未悬停时收回；
- **显示形态** `phase`：`idle` / `compact` / `expanded` / `settled`；`expanded` 与语义状态正交，任何阶段都可展开（悬停、`pin` 状态自动展开或 `expand(true)`），面板内容跟随当前状态显示进行中任务 / 结算结果 / 空闲说明；
- 主任务是优先级最高（其次最近更新）的任务，其余任务只以 `+N` 计数显示；若仍有其他任务，结束时直接切换主任务；
- **settled**：最后一个任务进入终态后显示结算条（`settleMs` 后回 idle）；若鼠标仍悬停则保持展开显示结果，移开才收起。

### 事件

- `island/change`：状态或任务结构变化时广播，参数为 `snapshot()`
- `island/action`：点击动作按钮时，`{ taskId, actionId }`
- `island/ready`：`islandPlugin` 提供完服务后触发

## 图标

`icons`（即 `AgentIsland.icons`，UMD 下在全局 `AgentIsland` 上）：`spark / check / cross / terminal / file / pencil / globe / search / eye / bolt / bell`，名字列表见 `iconNames`。图标是普通 SVG 字符串，可任意替换成自己的。

## 工程化

```bash
npm install
npm run dev        # Vite 开发服务器，打开演示页
npm run build      # 库构建：dist/agent-island.js (ESM)、.umd.cjs、.css、sourcemap、types/
npm run preview    # 预览构建产物
npm run typecheck  # tsc --noEmit（strict）
npm run lint       # Biome 格式与 lint 检查
npm run format     # Biome 格式化
npm run test       # Vitest + jsdom 单元测试
npm run test:watch # 监听模式
npm run check      # typecheck + lint + test + build（CI 同款）
```

- **产物**：`dist/agent-island.js`（ESM）、`dist/agent-island.umd.cjs`（UMD，全局 `AgentIsland`）、`dist/agent-island.css`、`dist/types/*.d.ts`，供本地或宿主直接引用；`package.json` 的 `exports` 服务本仓库的本地构建与预览。
- **测试覆盖**：Context 作用域 / 注入 / 事件 / 级联清理；弹簧收敛与数值稳定；Island 状态机（空闲、紧凑、等待确认、结算完成 / 失败、自定义状态与终态、通配兜底、悬停期间不缩小、Esc 与 Enter、动作点击与 `island/action`、`kind()` 注册注销、优先级 `+N`、固定 `barWidth`、进度快路径不重建 DOM、主题切换与 `destroy`）；液态贝塞尔 20 段路径、模态频率比与阻尼排序、reduced-motion 关闭随机偏移；示例插件与 `runCustom`。

### 参考

液态轮廓的模态模型参考了液滴振荡的经典结果，仅借用其频率比与阻尼随阶数变化的规律，振幅按 UI 场景做了收敛：

- Lord Rayleigh (1879), *On the capillary phenomena of jets*；二维液滴（柱状射流）本征频率 `ω_n = √(n(n²−1)σ/(ρR³))`，n ≥ 2，见 [Dong et al., Phys. Fluids 31, 087104 (2019), arXiv:1812.10630](https://arxiv.org/abs/1812.10630) 式 (1)。
- Lamb (1932), *Hydrodynamics*；黏性阻尼率 `Γ_l = (ν/R²)(l−1)(2l+1)` 与三维 Rayleigh–Lamb 频率 `ω_l² = l(l−1)(l+2)σ/(ρR³)`，见 [Bostwick & Steen, J. Fluid Mech. (2014)](https://cecas.clemson.edu/~jbostwi/wp-content/uploads/2017/07/jbbphsJFM2014sessile1.pdf)、[Wagoner et al., J. Fluid Mech. (2021)](https://doi.org/10.1017/jfm.2021.512)、[Shiratori et al. (2026)](https://arxiv.org/abs/2612.08740) 式 (1)。
- 闭曲线用低阶傅里叶模态/描述子表达与插值的做法见 [Bertrand, Queval & Maître, Signal Processing (1982)](https://doi.org/10.1016/0165-1684(82)90039-1)、[Ghosh & Jain, IEEE CG&A (1993)](http://people.ece.cornell.edu/land/PROJECTS/FourierInterpolation/index.html)。
- **CI**：`.github/workflows/ci.yml` 在 Node 22 上执行 `npm ci` 与 `npm run check`。
- **浏览器支持**：支持 `ResizeObserver`、CSS `clip-path: path()` 与 Pointer Events 的现代浏览器（Chrome / Edge 88+、Safari 14.1+、Firefox 97+）；样式读写使用 CSS 自定义属性。
- **许可**：MIT，见 `LICENSE`。

## 动效与性能

- 悬浮在屏幕上方（默认距顶 16px）的气泡，不贴边、不描边、不发光、无投影，也不自动播放任何粒子或波纹；
- 两套主题：默认暗色（深色气泡 + 浅色内容），`theme: "light"` / `setTheme("light")` 为纸面气泡 + 墨色内容；都只有一种主色；
- 三种轮廓只差宽、高、圆角：空闲圆气泡（40×40、圆角 20）→ 紧凑长条气泡（固定宽 `barWidth: 224`、高 40、圆角 20；结算条同宽）→ 展开面板（宽 360、圆角 22）；宽、高、圆角各走一条近临界阻尼的弹簧；
- 紧凑长条与结算条的宽度固定，不随标题文字测量伸缩，步骤切换时不会忽宽忽窄；标题占满剩余宽度，超出单行省略（`text-overflow: ellipsis`），宽度有上限、不会无限扩张；展开面板固定宽 360，标题过长同样省略；
- 进行中与结算共用同一条长条和同一个尾部槽位：进行中默认显示计时（每 `200ms` 刷新，等宽数字右对齐）；等待确认或带进度时，等待圆点 / 进度环占用槽位、计时让出；任务结束后同一槽位改显「完成」或「失败」，图标换成对勾 / 叉号，时长保留在展开面板的「完成 · 用时」里；图标、标题与槽位文字做了按字体度量的光学垂直校正，避免中文与等宽数字一高一低；
- 尺寸变化时只沿宽高方向做很小幅度的挤压拉伸（约 ±1~2%）；去掉待机呼吸与三点加载动画；
- 轮廓由 JS 每帧重算为 20 段三次贝塞尔闭合路径（每条边 4 段 + 四个连续弯角），包围盒贴合目标宽高；这是**液态贝塞尔**，法向位移不是逐点噪声，而是边界上低阶傅里叶模态的叠加 `u(s,t) = Σ x_n(t)·cos(2π·n·s + φ_n)`（n = 2..5，s 为沿轮廓顺时针的归一化弧长）：每个模态是一个带黏性阻尼的谐振子，由随机速度脉冲与状态切换脉冲激励；频率比 `ω_n ∝ √(n(n²−1))` 取自 Rayleigh 二维液滴色散关系（n = 2 为四极基频模，基频周期约 1.6s），阻尼比按 Lamb 的 `Γ_n ∝ (n−1)(2n+1)` 缩放（ζ₂ = 0.16，高阶更快衰减），所以低阶慢而大、高阶快而小，不同频率叠加成不重复的流动波纹；n ≥ 2 模态沿周长均值为零，面积一阶不变；振幅刻意克制（基频模态峰值约 0.5~0.7px，单模态上限 1.2px，四模态叠加后通常不到 1px），只在状态变化和加载时有很轻的起伏，不抢内容。每条边 3 个内部节点的沿边位置（0.18~0.32 / 0.42~0.58 / 0.68~0.82）与控制柄张力（±18%）另做小幅随机游走打破完全对称，四段曲线在节点处切线沿边、C1 连续；四个弯角横/纵控制柄长度取自同一模态场在弯角处的取值（约 ±7%，夹在 80%~120%），边角随液面一起轻微胖瘦；弯角控制柄基准在圆近似 0.552 与展开态 0.622 之间插值；四边另有临界阻尼的「形状情绪」弹簧——外鼓成枕头（空闲展开 +1.6、进行中 +0.8~+1.3、成功 +0.7）或向内收腰（等待确认 −2.0、失败 −1.3），加载中（进行中且非等待）活跃度最高、由轮廓自身表达加载，其余状态按情绪幅度降低激励；reduced-motion 下模态不激励、保持静止，回到规整对称轮廓；形变速度只叠加很轻的拉伸与收腰（各约 1px）；内容用同一条 `clip-path` 裁切，只有键盘聚焦时显出 1.5px 前景色内描边；
- 性能：内容节点在初始化时一次建好，之后只改文字与显隐（状态切换不会在指针下重建 DOM，也不会出现透明度闪烁）；进行中与结算复用同一个长条与尾部槽位，切换只换内容，不会出现两层文字重叠重影；`ResizeObserver` 只观察展开面板测量其高度（长条宽度固定，不需要测量文字），渲染路径不读布局；帧循环只写样式，不查 DOM，且宽高、`--e/--a`、`transform` 做字符串缓存、值不变不写；轮廓路径只在变化时写入，未聚焦时不生成焦点描边路径（再省一条路径），随机目标错峰生成而非每帧 `Math.random`；权重归零后停止随机游走与路径重算；进度更新只写 CSS 变量，不重建 DOM；
- `prefers-reduced-motion: reduce` 下形变仍由弹簧与贝塞尔曲线驱动保持丝滑，只关闭挤压与动态轮廓（随机偏移归零、轮廓静止）；
- 组件不自动播放任何内容；演示页里的自动演示只在页面加载后跑一次，可随时「停止」。
