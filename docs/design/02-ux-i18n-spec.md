# VisionStudio 体验设计规范（Phase 2：i18n 架构与主题/语言切换交互）

> 适用范围：VisionStudio 全部界面文案的双语化（zh-CN / en-US）、明暗主题切换交互、AppBar 右区布局、无障碍与 e2e 兼容。
> 上游依赖：Phase 1 视觉规范（`01-visual-design-spec.md`）已冻结——本文只消费其 token 与组件要点，不修改任何视觉值。
> 分工红线不变：**MUI 管视觉 token，Tailwind 仅管布局**。本文管的是：文案从哪来、语言怎么切、偏好怎么存、可访问名怎么定。
> 目标读者：Phase 3 前端落地工程师，全部 API 给出可直接编码的 TypeScript 签名。

---

## 0. 结论速览（TL;DR）

| 决策点 | 结论 |
|---|---|
| i18n 方案 | 轻量自研：`src/shared/i18n/` 四文件，扁平 key + `{param}` 插值，双语言全量静态打包（不引入 i18next，无运行时懒加载） |
| 状态归属 | `locale` 与 `themeMode` 存入 **settingsStore**（persist localStorage），persist version 1→2，migrate 缺省回 `zh-CN` / `light` |
| 切换重渲染 | `useTranslation()` 订阅 settingsStore 的 `locale` 切片；语言切换 → zustand 通知 → 全部文案组件重渲染 |
| 文案迁移 | `MESSAGES` 改造为 `t()` 薄包装（getter），**非 React 调用点零改动即双语正确**；React 组件逐文件换 `useTranslation().t()` |
| 工具块文案 | **domain/tools/*.ts 零改动**（契约 executor.ts 冻结）。平行字典 `tools.{kind}.*` 放 locale 文件，ParamPanel/ToolPalette 渲染时解析，缺失回退 schema 中文 |
| AppBar 右区顺序 | 状态 Chip（cv/ort）→ ProjectPicker → 竖分隔线 → 主题切换（36px）→ 语言切换（36px），56px 高度不变 |
| e2e 兼容 | 默认 locale `zh-CN`；**zh-CN 字典中 e2e 依赖键值与现文案逐字节一致**（§5.2 冻结清单）；e2e 代码零改动 |
| 文件改动面 | 新增 6 个文件；修改 5 个文件（contracts 增补/settingsStore/messages/App/AppBar）；Sidebar 与 features 组件为 Phase 3 逐文件替换；**domain/ 与 e2e/ 零改动** |

---

## 1. 背景与设计原则

VisionStudio 现状：界面语言固定简体中文，文案有两个来源——`src/shared/constants/messages.ts`（约 108 条收敛文案 + 2 个模块级模板函数 + MESSAGES 内 3 个模板函数）与组件内一次性字面量（Sidebar 导航、AppBar Chip、ProjectCard Tooltip、ParamPanel 字段、Toolbar/NodeCard 状态映射等），另有 `domain/tools/*.ts` 的 paramSchema 中文 label/description/options。

Phase 2 要在不破坏现有 e2e、不违反冻结契约、不大改视觉的前提下，补齐「语言切换 + 主题切换」两条体验通路。

### 1.1 五条设计原则

| # | 原则 | 落地含义 |
|---|------|----------|
| U1 | **切换即时生效** | 语言/主题切换无刷新、无闪烁、全界面同步更新；不做「保存后重启生效」 |
| U2 | **偏好持久** | 语言与主题进 settingsStore 持久化，刷新/重开浏览器后保持 |
| U3 | **调用点最小扰动** | 优先改造收敛点（messages.ts）而非 108 个调用点；工具块源文件零改动 |
| U4 | **e2e 不破** | 默认 zh-CN；可访问名（aria-label/按钮文案）在 zh-CN 下与现值完全一致，e2e 零改动 |
| U5 | **不过度设计** | 两语言全量打包（约 5–7KB gzip）；key 两级为主（module.key），tools 模块允许四级；不做 namespace 懒加载、不做 ICU 复数/性别语法（当前文案无数复数场景） |

### 1.2 明确不做（防返工）

- ❌ 引入 i18next / react-intl / formatjs 等重型库；
- ❌ 运行时语言包动态 import（两语言全量静态打包）；
- ❌ 翻译用户数据：项目名、图像文件名、标注类别名（如「目标」）、模型文件名是**数据不是界面文案**，一律不进字典；
- ❌ 导出 JSON（标注导出）内容双语化——导出格式是数据契约，不随 UI 语言变化；
- ❌ en-US 下修改视觉 token 或字体栈（Phase 1 已冻结中文优先字体栈，拉丁字形由栈内 Helvetica/Arial/system-ui 兜底，够用）。

---

## 2. i18n 架构设计

### 2.1 文件结构（全部新增，共 4 文件 + 2 组件）

```
src/shared/i18n/
├── types.ts          # Locale/ThemeMode/TranslationParams/MessageKey 等纯类型（零运行时依赖）
├── locales/
│   ├── zh-CN.ts      # 中文字典（来源真值，source of truth）
│   └── en-US.ts      # 英文字典（类型强制与 zh-CN 结构完全一致）
└── index.ts          # 字典扁平化 + translate/t/useTranslation + LOCALES 元数据

src/app/Layout/
├── ThemeToggle.tsx   # AppBar 明/暗切换按钮（新增）
└── LanguageMenu.tsx  # AppBar 语言切换按钮 + Menu（新增）
```

**依赖方向（防循环引用，架构约束）：**

```
i18n/types.ts ──(仅类型，编译期擦除)──▶ settingsStore.ts   ✅ 允许
i18n/index.ts ──(运行时)──▶ settingsStore.ts               ✅ 允许
settingsStore.ts ──▶ i18n/index.ts                         ❌ 禁止（会成环）
domain/tools/*.ts ──▶ i18n/*                               ❌ 禁止（domain 层保持零 UI 依赖）
features/* 与 app/* ──▶ i18n/index.ts                      ✅ 允许
```

### 2.2 类型定义（`src/shared/i18n/types.ts`）

```ts
/** 界面语言。 */
export type Locale = 'zh-CN' | 'en-US';

/** 主题模式。'system' 为类型层保留（Phase 1 theme 层已支持三态解析），本期 UI 只暴露 light/dark 二态切换。 */
export type ThemeMode = 'light' | 'dark' | 'system';

/** 插值参数：t('x', { title: '阈值分割' }) */
export type TranslationParams = Record<string, string | number>;

/** 把嵌套字典对象压平成 'module.key' 点路径的联合类型（编译期，递归模板类型）。 */
export type FlattenKeys<T> = {
  [K in keyof T & string]: T[K] extends string
    ? K
    : T[K] extends object
      ? `${K}.${FlattenKeys<T[K]>}`
      : never;
}[keyof T & string];

/** 全部合法文案 key（由 zh-CN 字典推导，写错 key 直接编译报错）。 */
export type MessageKey = FlattenKeys<typeof import('./locales/zh-CN').zhCN>;
```

> 注：`MessageKey` 也可显式写在 zh-CN.ts 导出，避免深层 import 类型；两种等价，实现者二选一即可。

### 2.3 字典组织与 key 命名规范

- **授权结构**：按模块分组的嵌套对象（书写友好），运行时启动时一次性 `flatten()` 成点路径 Map（非懒加载，模块加载即完成，开销可忽略）。
- **模块划分**（10 个，与任务书对齐，`等` 内酌情收敛）：

| 模块 | 内容 | 典型 key |
|---|---|---|
| `common` | 应用名、通用动作（取消/删除/关闭/重命名/创建）、系统级兜底文案 | `common.appName`、`common.cancel`、`common.unknownError` |
| `projects` | 项目 CRUD、卡片、新建对话框、确认删除 | `projects.created`、`projects.deleteConfirm` |
| `images` | 上传/删除/灯箱/空态 | `images.uploaded`、`images.importSummary` |
| `pipeline` | 画布/运行/模型绑定/节点状态词 | `pipeline.running`、`pipeline.nodeRunning`、`pipeline.state.ok` |
| `annotate` | 标注保存/删除/导出/工具条 | `annotate.saved`、`annotate.minPoints` |
| `engine` | OpenCV/ORT 运行时状态（AppBar Chip 复用） | `engine.cvReady`、`engine.ortWebgpu` |
| `settings` | 本期新增的偏好 UI 文案 | `settings.language`、`settings.theme` |
| `appBar` | 顶栏专属（切换按钮、tooltip、项目选择器辅助） | `appBar.switchLanguage`、`appBar.toDark` |
| `sidebar` | 四页导航 + 底部版本说明 | `sidebar.nav.pipeline` |
| `tools` | 工具块注册表平行字典（§2.8），允许四级：`tools.{kind}.params.{fieldKey}.label` | `tools.threshold.name` |

- **key 命名**：点分小驼峰，`模块.语义`，动词性文案用动宾（`projects.deleteConfirm`），状态词用名词（`pipeline.state.ok`）。
- **插值占位符**：`{paramName}` 小驼峰，如 `正在运行「{title}」…`。正则 `/\{(\w+)\}/g` 替换，缺参原样保留占位符并在 DEV 控制台告警。
- **zh-CN.ts 是真值**：en-US.ts 用深递归同构类型强制对齐——少 key、多 key、嵌套形状不符全部编译期报错：

```ts
// locales/en-US.ts
import type { zhCN } from './zh-CN';
type DeepSame<T> = { [K in keyof T]: T[K] extends string ? string : DeepSame<T[K]> };
export const enUS: DeepSame<typeof zhCN> = { /* ... */ };
```

### 2.4 核心 API（`src/shared/i18n/index.ts`）

```ts
import { useCallback, useMemo } from 'react';
import { useSettingsStore } from '@shared/stores/settingsStore';
import { zhCN } from './locales/zh-CN';
import { enUS } from './locales/en-US';
import type { Locale, MessageKey, TranslationParams } from './types';

const DICTS = { 'zh-CN': zhCN, 'en-US': enUS } as const;

/** 启动时一次性扁平化（非懒加载）；key 即 FlattenKeys 产出的点路径。 */
function flatten(node: object, prefix = ''): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(node)) {
    const path = prefix ? `${prefix}.${k}` : k;
    if (typeof v === 'string') out[path] = v;
    else Object.assign(out, flatten(v, path));
  }
  return out;
}
const FLAT: Record<Locale, Record<string, string>> = {
  'zh-CN': flatten(zhCN),
  'en-US': flatten(enUS),
};

const PARAM_RE = /\{(\w+)\}/g;

/** 纯翻译函数：locale 缺 key 回退 zh-CN；两者皆缺返回 key 本身 + DEV 告警。 */
export function translate(locale: Locale, key: MessageKey, params?: TranslationParams): string {
  const raw = FLAT[locale][key] ?? FLAT['zh-CN'][key];
  if (raw === undefined) {
    if (import.meta.env.DEV) console.warn(`[i18n] 缺失文案 key: ${key}`);
    return key;
  }
  return params ? raw.replace(PARAM_RE, (_, p) => String(params[p] ?? `{${p}}`)) : raw;
}

/** 非 React 环境入口（store action / 错误构造 / 纯函数渲染）：调用时刻解析当前语言。 */
export function t(key: MessageKey, params?: TranslationParams): string {
  return translate(useSettingsStore.getState().locale, key, params);
}

/** React 组件入口：订阅 locale，语言切换时所有调用组件同步重渲染。 */
export function useTranslation(): { t: (key: MessageKey, params?: TranslationParams) => string; locale: Locale } {
  const locale = useSettingsStore((s) => s.locale);
  const tf = useCallback(
    (key: MessageKey, params?: TranslationParams) => translate(locale, key, params),
    [locale],
  );
  return useMemo(() => ({ t: tf, locale }), [tf, locale]);
}

/** 语言菜单元数据：nativeName 永远以该语言自身书写（不翻译），保证误切语言后可自救。 */
export const LOCALES = [
  { code: 'zh-CN', nativeName: '简体中文' },
  { code: 'en-US', nativeName: 'English' },
] as const satisfies readonly { code: Locale; nativeName: string }[];

export type { Locale, ThemeMode, MessageKey, TranslationParams } from './types';
```

**重渲染保证（实现要点，写给 Phase 3）：**

1. `useTranslation` 内部是 `useSettingsStore((s) => s.locale)`——zustand selector 订阅，`setLocale` 触发所有订阅组件重渲染。**任何渲染文案的组件必须调用 `useTranslation()`**（哪怕只用 `t`），这是唯一的订阅途径。
2. React Flow 自定义节点（NodeCard）、ToastHost、ConfirmDialog 都是普通 React 组件，同样走 `useTranslation()`，语言切换即时更新，无需特殊处理。
3. 非 React 调用点（`useProjectStore` 的 toast、`errors.ts` 的 AppError 构造、`fsAccess.ts` 的选择器描述）改用全局 `t()`：文案在**调用时刻**解析，切换语言后新产生的 toast/错误即为新语言；已显示的旧 toast 保持旧语言 3.5 秒后自动消失（接受，见 §7 风险表）。
4. 切换语言时同步副作用：`document.documentElement.lang = locale`（读屏发音与浏览器翻译提示正确），挂在 App 层 useEffect。

### 2.5 settingsStore 扩展与 persist 迁移

**契约修订（v1.2 增补，仿 v1.1 先例，只动 SettingsStore 一个接口）：**

```ts
// src/shared/contracts/stores.ts —— SettingsStore 增加 2 数据字段 + 2 action，其余成员一字不改
export interface SettingsStore {
  lastProjectId: ProjectId | null;
  preferWebGPU: boolean;
  lastLabel: string;
  /** 界面语言（v1.2 新增）。缺省 'zh-CN'。 */
  locale: Locale;
  /** 主题模式（v1.2 新增）。缺省 'light'；'system' 类型保留，UI 本期不暴露。 */
  themeMode: ThemeMode;
  setLastProject(id: ProjectId | null): void;
  setPreferWebGPU(v: boolean): void;
  setLastLabel(l: string): void;
  /** 切换界面语言（v1.2 新增）。 */
  setLocale(l: Locale): void;
  /** 切换主题模式（v1.2 新增）。 */
  setThemeMode(m: ThemeMode): void;
}
```

**settingsStore 实现要点**（在现有文件上只加不改，persist version 1→2）：

```ts
import type { Locale, ThemeMode } from '@shared/i18n/types'; // 仅类型，不成环

export const useSettingsStore = create<SettingsStore>()(
  persist(
    (set) => ({
      lastProjectId: null,
      preferWebGPU: true,
      lastLabel: DEFAULT_LABEL,
      locale: 'zh-CN' as Locale,
      themeMode: 'light' as ThemeMode,

      // …原有三个 action 保持不动…
      setLocale: (l: Locale) => set({ locale: l }),
      setThemeMode: (m: ThemeMode) => set({ themeMode: m }),
    }),
    {
      name: SETTINGS_STORAGE_KEY,
      version: 2, // 1 → 2
      storage: createJSONStorage(() => localStorage),
      partialize: (s) => ({
        lastProjectId: s.lastProjectId,
        preferWebGPU: s.preferWebGPU,
        lastLabel: s.lastLabel,
        locale: s.locale,       // 新增持久化
        themeMode: s.themeMode, // 新增持久化
      }),
      /** v1→v2 迁移：旧数据无 locale/themeMode，缺省回 zh-CN / light。 */
      migrate: (persisted) => {
        const p = (persisted ?? {}) as Record<string, unknown>;
        return {
          ...p,
          locale: typeof p.locale === 'string' && p.locale === 'en-US' ? p.locale : 'zh-CN',
          themeMode: p.themeMode === 'dark' || p.themeMode === 'system' ? p.themeMode : 'light',
        };
      },
    },
  ),
);
```

**无闪烁保证**：zustand persist 对 localStorage 是**同步 hydrate**（store 创建时即读完毕），`App` 首帧渲染前 `themeMode` 已就绪 → `ThemeProvider` 首次 useMemo 就产出正确主题，无亮暗闪变。不要把语言/主题恢复放到 useEffect 异步链里。

**主题接线（App.tsx ThemeManager 改造，与 Phase 1 §3.3 对齐）：**

```tsx
/** 解析实际模式：'system' 跟随 matchMedia（本期 UI 不产生该值，类型兼容保留）。 */
function useResolvedMode(): 'light' | 'dark' {
  const themeMode = useSettingsStore((s) => s.themeMode);
  const [systemDark, setSystemDark] = useState(
    () => window.matchMedia('(prefers-color-scheme: dark)').matches,
  );
  useEffect(() => {
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = (e: MediaQueryListEvent) => setSystemDark(e.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);
  return themeMode === 'system' ? (systemDark ? 'dark' : 'light') : themeMode;
}

function ThemeManager({ children }: { children: ReactNode }): JSX.Element {
  const mode = useResolvedMode();
  const theme = useMemo(() => createVsTheme(mode), [mode]); // Phase 1 的 createVsTheme
  useEffect(() => {
    document.documentElement.dataset.vsTheme = mode; // 驱动 --vs-* 变量切换
  }, [mode]);
  return (
    <ThemeProvider theme={theme}>
      <CssBaseline />
      {children}
    </ThemeProvider>
  );
}
```

语言副作用（App 层追加一个 effect）：

```tsx
const locale = useSettingsStore((s) => s.locale);
useEffect(() => {
  document.documentElement.lang = locale;
}, [locale]);
```

### 2.6 文案迁移策略（MESSAGES 薄包装 → 逐文件替换）

**三步走，第一步零调用点改动：**

**第 1 步（立即生效，全工程仅动 messages.ts）**：`MESSAGES` 常量改为 getter 薄包装，每个属性在**读取时刻**经全局 `t()` 解析；三个模板函数改为一行 t 调用。模块级 `msgImportSummary/msgImportItemFailed` 同理。

```ts
// src/shared/constants/messages.ts（改造后骨架）
import { t } from '@shared/i18n';
import type { MessageKey } from '@shared/i18n/types';

export function msgImportSummary(ok: number, failed: number): string {
  return t('images.importSummary', { ok, failed });
}
export function msgImportItemFailed(fileName: string, reason: string): string {
  return t('images.importItemFailed', { fileName, reason });
}

export const MESSAGES = {
  get APP_NAME() { return t('common.appName'); },
  get PROJECT_CREATED() { return t('projects.created'); },
  GRAPH_NODE_RUNNING: (title: string): string => t('pipeline.nodeRunning', { title }),
  CONFIRM_DELETE_PROJECT: (name: string): string => t('projects.deleteConfirm', { name }),
  // …其余条目同规则，一条一个 getter / 模板包装…
} as const;
```

效果：**store action 等非 React 调用点（约 40 处 `MESSAGES.X`）一行不改**，产生的 toast/confirm 即随当前语言变化。React JSX 里的 `MESSAGES.X` 值也正确（渲染时求值），但组件还不会因切语言而重渲染——由第 2 步解决。

**第 2 步（Phase 3 逐文件替换）**：React 组件内 `MESSAGES.X` → `const { t } = useTranslation(); t('x.y')`，替换时顺带把该组件内的一次性中文（Tooltip、状态映射表、aria-label）一并补进字典。替换优先级：AppBar/Sidebar（本期必改）→ ParamPanel/ToolPalette/NodeCard/Toolbar（工具链路）→ 其余页面。单文件完成即该文件完全响应切换。

**第 3 步（收尾）**：全部 JSX 调用点替换后 `grep -r "MESSAGES\." src/` 归零，删除 messages.ts（或保留一个版本周期标 `@deprecated` 再删，二选一，建议直接删）。

**messages.ts 现有键 → i18n key 映射规则与典型样例**（全量 108 条按同样规则机械映射，Phase 3 执行时以本表规则为准）：

映射规则：
1. `MESSAGES.{SCREAMING_SNAKE}` → `模块.小驼峰语义`，按语义归入 §2.3 模块（前缀 PROJECT_*→projects、IMAGE_*→images、GRAPH_*/PIPELINE_*/MODEL_*→pipeline、ANNOTATION_*→annotate、CV_*/ORT_*→engine、NETWORK_*/STORAGE_*/UNKNOWN_ERROR/OPERATION_CANCELLED/APP_NAME→common）；
2. 模板函数 → 同名 key + `{param}` 占位（参数名小驼峰：`title/name/ok/failed/reason/fileName`）；
3. **e2e 依赖键的 zh-CN 值逐字节冻结**（§5.2 清单），映射时只改 key 不改值；
4. 组件内一次性文案按「所在组件语义」归模块（ProjectCard 的 Tooltip → projects.*，LabelBar → annotate.*）。

| 现有键 / 现文案 | i18n key | zh-CN（冻结处标 ❄） | en-US |
|---|---|---|---|
| `APP_NAME` | `common.appName` | `VisionStudio 视觉工作台` | `VisionStudio Workspace` |
| `PROJECT_CREATED` | `projects.created` | `项目已创建` ❄(toast 无 e2e 依赖，值建议保持) | `Project created` |
| `PROJECT_NOT_SELECTED` | `projects.notSelected` | `请先选择或创建项目` ❄ | `Select or create a project first` |
| `PROJECT_NAME_EMPTY` | `projects.nameEmpty` | `项目名称不能为空` ❄ | `Project name cannot be empty` |
| `CONFIRM_DELETE_PROJECT(name)` | `projects.deleteConfirm` | `确定删除项目「{name}」吗？其图像、标注与模型将一并删除，此操作不可恢复。` | `Delete project "{name}"? Its images, annotations and models will be removed. This cannot be undone.` |
| `IMAGE_UPLOADED` | `images.uploaded` | `图像已入库` | `Images imported` |
| `msgImportSummary(ok,failed)` | `images.importSummary` | `成功 {ok} 张 / 失败 {failed} 张` | `{ok} succeeded / {failed} failed` |
| `MODEL_INVALID_EXT` | `pipeline.modelInvalidExt` | `仅支持 .onnx 模型文件` | `Only .onnx model files are supported` |
| `GRAPH_NODE_RUNNING(title)` | `pipeline.nodeRunning` | `正在运行「{title}」…` | `Running "{title}"…` |
| `GRAPH_EMPTY_TITLE` | `pipeline.emptyTitle` | `画布为空` ❄ | `Canvas is empty` |
| `PIPELINE_EMPTY_CANVAS` | `pipeline.emptyCanvasHint` | `画布为空，请先添加工具块` ❄ | `Canvas is empty — add a tool block first` |
| `GRAPH_RESULT_STRIP` | `pipeline.resultStrip` | `结果预览` ❄ | `Result preview` |
| `ANNOTATION_MIN_POINTS` | `annotate.minPoints` | `多边形至少需要 3 个顶点` | `A polygon needs at least 3 vertices` |
| `CV_READY` | `engine.cvReady` | `视觉库就绪` | `OpenCV ready` |
| `ORT_BACKEND_WEBGPU` | `engine.ortWebgpu` | `推理：WebGPU` | `Inference: WebGPU` |
| `NETWORK_OFFLINE` | `common.networkOffline` | `网络连接已断开，部分功能不可用` | `You are offline. Some features are unavailable` |
| `STORAGE_QUOTA_EXCEEDED` | `common.storageQuota` | `浏览器存储空间不足，请删除部分项目或图片后重试` | `Storage is full. Remove some projects or images and retry` |
| `UNKNOWN_ERROR` | `common.unknownError` | `发生未知错误，请重试` | `Something went wrong. Please retry` |
| （新）语言按钮 | `appBar.switchLanguage` | `切换语言` | `Switch language` |
| （新）主题按钮 | `appBar.toDark` / `appBar.toLight` | `切换到深色模式` / `切换到浅色模式` | `Switch to dark mode` / `Switch to light mode` |
| （新）ProjectPicker 辅助 | `projects.pickerEmpty` / `projects.switchProject` | `未选择项目` ❄ / `切换项目` | `No project selected` / `Switch project` |

**组件内一次性文案补充映射（抽样，Phase 3 全量照此规则）：**

| 现文案（位置） | i18n key |
|---|---|
| `项目管理 / 图像源 / 工具流画布 / 标注工作台`（Sidebar NAV_ITEMS） | `sidebar.nav.projects / images / pipeline / annotate` ❄ |
| `视觉库加载中/就绪/加载失败/未加载`（AppBar cvChipProps） | `engine.cvLoading / cvReady / cvFailed / cvIdle` |
| `新建项目 / 创建 / 取消 / 项目名称`（ProjectsPage、NewProjectDialog） | `projects.create / common.confirmCreate / common.cancel / projects.nameLabel` ❄ |
| `重命名 / 删除项目 / 确认重命名 / 取消 / 当前`（ProjectCard） | `projects.rename / projects.delete / projects.renameConfirm / common.cancel / projects.currentBadge` |
| `选择图像 / 暂无图像 / 上一张 / 下一张 / 关闭 / 删除图像`（ImagesPage、Lightbox、ThumbCell） | `images.pick / images.emptyTitle / images.prev / images.next / common.close / images.delete` ❄ |
| `待运行 / 运行中 / 完成 / 失败 / 已取消`（Toolbar/NodeCard/PreviewDialog 三处重复映射） | `pipeline.state.idle / running / ok / error / cancelled` ❄（三处共用同一组 key，消除重复） |
| `传统算法 / 深度学习`（ToolPalette 分组） | `tools.category.traditional / dl` |
| `矩形标注 / 多边形标注 / 选择 / 移动`（LabelBar） | `annotate.tool.rect / polygon / select` |
| `导出确认 / 仍要导出`（AnnotatePage） | `annotate.exportConfirmTitle / exportAnyway` |
| `未知工具块`（NodeCard、nodeTitle.ts） | `common.unknownTool` |
| `图像文件`（fsAccess.ts 选择器类型描述） | `images.fsTypeDescription` |

### 2.7 domain/tools paramSchema 迁移方案（工具块源文件零改动）

**约束回顾**：`ParamField`/`ToolMeta` 定义在冻结契约 `contracts/executor.ts`（`label: string` 中文、`help?: string`、`options[].label` 中文）；8 个工具文件与 registry.ts 均冻结稳定。给契约加 `labelKey`、或把 schema 的 label 换成 i18n key，都要动冻结文件 + 8 个工具文件 + 所有执行器内 `PARAM_SCHEMA[n]` 下标引用，扰动面大且无收益。

**选定方案：平行字典（registry 外挂翻译），domain 零改动。**

1. locale 文件中增设 `tools` 模块，结构与注册表平行，按 `kind` → `fieldKey` → `optionValue` 三级寻址：

```ts
// locales/zh-CN.ts（节选）
tools: {
  category: { traditional: '传统算法', dl: '深度学习' },
  threshold: {
    name: '阈值分割',           // ← ToolMeta.title
    desc: '固定/Otsu/自适应阈值二值化，支持前景黑白反转。', // ← ToolMeta.description
    params: {
      method: {
        label: '阈值方法',
        options: { fixed: '固定阈值', otsu: 'Otsu 自动阈值', adaptive_mean: '自适应（均值）', adaptive_gauss: '自适应（高斯）' },
      },
      value: { label: '阈值', help: '仅固定阈值方法生效' },
      blockSize: { label: '邻域窗口', help: '自适应方法生效，奇数' },
      c: { label: '常数 C', help: '自适应方法生效，从均值/加权均值减去' },
      invert: { label: '黑白反转' },
    },
  },
  // …其余 7 个工具同构；onnxSegment/onnxDetect 的 labels 选项等同理
},
```

2. i18n 提供工具专用解析函数（key 动态拼接，不走 MessageKey 强类型；**回退链：当前语言 → zh-CN → schema 原中文**，字典缺项永不白屏）：

```ts
// i18n/index.ts 追加
import type { NodeKind } from '@shared/types';

/** 工具块文案解析：tools.{kind}.{path}，缺失回退 fallback（= schema 中文）。 */
export function toolText(kind: NodeKind, path: string, fallback: string, params?: TranslationParams): string {
  const locale = useSettingsStore.getState().locale;
  const raw = FLAT[locale][`tools.${kind}.${path}`] ?? FLAT['zh-CN'][`tools.${kind}.${path}`];
  if (raw === undefined) return fallback;
  return params ? raw.replace(PARAM_RE, (_, p) => String(params[p] ?? `{${p}}`)) : raw;
}
/** React 版：订阅 locale。 */
export function useToolText() {
  const locale = useSettingsStore((s) => s.locale);
  return useCallback(
    (kind: NodeKind, path: string, fallback: string) => {
      const raw = FLAT[locale][`tools.${kind}.${path}`] ?? FLAT['zh-CN'][`tools.${kind}.${path}`];
      return raw ?? fallback;
    },
    [locale],
  );
}
```

3. **消费点替换表**（Phase 3 执行，全部在 features 层）：

| 消费点 | 现取值 | 改为 |
|---|---|---|
| ToolPalette 工具名/Tooltip/分组 | `meta.title` / `meta.description` / 字面量 | `useToolText()(kind,'name',meta.title)` / `('desc',meta.description)` / `t('tools.category.traditional')` |
| ParamPanel 字段 label / help | `field.label` / `field.help` | `toolText(kind, \`params.${f.key}.label\`, f.label)` / help 同理（help 缺失时不渲染行） |
| ParamPanel select 选项 label | `opt.label` | `toolText(kind, \`params.${f.key}.options.${opt.value}\`, opt.label)`（按 value 寻址，value 冻结不变）。注：数值字面量 key（如 canny aperture 的 '3'/'5'/'7'）经 DeepSame 推断为数字键、flatten 后即字符串键，toolText 运行时寻址无需特殊处理（Phase 3 已实测） |
| NodeCard / nodeTitle / PreviewDialog 标题 | `meta.title` | `toolText(kind,'name',meta.title)`；未注册兜底 `t('common.unknownTool')` |
| ParamPanel switch 状态 | `'已开启'/'已关闭'` | `t('common.on') / t('common.off')` |

4. e2e 影响为零：zh-CN 下 `tools.*` 值与 schema 中文完全一致（如「阈值分割」），`getByText('阈值分割')` 照常命中。

---

## 3. 交互设计

### 3.1 切换任务流程图

```
用户点击 AppBar 图标按钮
        │
        ▼
┌──────────────────┐        ┌──────────────────────────────┐
│ 主题切换按钮       │        │ 语言切换按钮                   │
│ (ThemeToggle)    │        │ (LanguageMenu)               │
└────┬─────────────┘        └────┬─────────────────────────┘
     │ 单击（一击直达，无确认）      │ 单击弹出 Menu（两语言，当前项打勾）
     ▼                          ▼
setThemeMode('dark'|'light')   setLocale('zh-CN'|'en-US')
     │                          │
     ▼                          ▼
settingsStore 更新（zustand）    settingsStore 更新（zustand）
     │                          │
     ├─▶ ThemeProvider useMemo 重建 theme（palette/token 换源）
     ├─▶ useEffect: html[data-vs-theme] 切换 → --vs-* CSS 变量整组切换
     │                          ├─▶ 所有 useTranslation() 订阅组件重渲染
     └─▶ persist 写 localStorage │
                                └─▶ useEffect: <html lang> 同步
     ▼                          ▼
即时生效（无刷新/无闪烁），刷新后偏好保持
```

语言菜单内部流程：点击 Menu 项 → `setLocale` → 菜单关闭（MUI 默认）→ 全界面文案更新。**无需确认对话框**（可逆操作，Nielsen「用户控制与自由」）；误切语言的用户可凭菜单中的母语项（简体中文/English 原生书写）一键切回。

### 3.2 语言切换（LanguageMenu）

```tsx
// src/app/Layout/LanguageMenu.tsx（新增，骨架）
import { useState } from 'react';
import { Check, MenuItem, Menu, Tooltip, IconButton } from '@mui/material';
import TranslateOutlined from '@mui/icons-material/TranslateOutlined';
import { LOCALES, useTranslation } from '@shared/i18n';
import { useSettingsStore } from '@shared/stores/settingsStore';

export default function LanguageMenu(): JSX.Element {
  const { t, locale } = useTranslation();
  const setLocale = useSettingsStore((s) => s.setLocale);
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);

  // 可见 tooltip 双语；aria-label 用当前语言单语（读屏简洁）
  const label = t('appBar.switchLanguage');                       // zh: 切换语言 / en: Switch language
  const tooltip = locale === 'zh-CN' ? `${label} / Switch language` : `${label} / 切换语言`;

  return (
    <>
      <Tooltip title={tooltip} placement="bottom">
        <IconButton
          size="medium"
          aria-label={label}
          aria-haspopup="menu"
          aria-expanded={anchor !== null}
          onClick={(e) => setAnchor(e.currentTarget)}
          sx={{ width: 36, height: 36, borderRadius: 1 }}
        >
          <TranslateOutlined fontSize="small" />
        </IconButton>
      </Tooltip>
      <Menu
        anchorEl={anchor}
        open={anchor !== null}
        onClose={() => setAnchor(null)}
        anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }}
        transformOrigin={{ vertical: 'top', horizontal: 'right' }}
      >
        {LOCALES.map(({ code, nativeName }) => (
          <MenuItem
            key={code}
            selected={code === locale}
            onClick={() => { setLocale(code); setAnchor(null); }}
            dense
            sx={{ minHeight: 36, minWidth: 160, gap: 1 }}
          >
            {nativeName /* 简体中文 / English：永远原生书写，不随界面语言翻译 */}
            {code === locale && <Check fontSize="small" sx={{ ml: 'auto' }} aria-hidden />}
          </MenuItem>
        ))}
      </Menu>
    </>
  );
}
```

交互要点：
- 图标 `TranslateOutlined`，语义跨语言通用（不用国旗——国旗代表国家不是语言，且色弱/政治中性考虑）；
- 当前语言项：`selected` 态（底 `--vs-bg-selected`）+ Check 图标（`aria-hidden`，选中状态已由 `aria-selected`/底色表达，避免读屏重复）；
- 键盘：Tab 到按钮 → Enter/Space 打开 → ↑↓ 移动 → Enter 选中 → Esc 关回按钮焦点（MUI Menu 原生行为，零额外代码）；
- Menu 最大宽度 160px，body2 字号（14px），与 ProjectPicker 菜单视觉同族。

### 3.3 主题切换（ThemeToggle）

```tsx
// src/app/Layout/ThemeToggle.tsx（新增，骨架）
import { Tooltip, IconButton } from '@mui/material';
import DarkModeOutlined from '@mui/icons-material/DarkModeOutlined';
import LightModeOutlined from '@mui/icons-material/LightModeOutlined';
import { useTranslation } from '@shared/i18n';
import { useSettingsStore } from '@shared/stores/settingsStore';

export default function ThemeToggle(): JSX.Element {
  const { t } = useTranslation();
  const themeMode = useSettingsStore((s) => s.themeMode);
  const setThemeMode = useSettingsStore((s) => s.setThemeMode);
  const isDark = themeMode === 'dark'; // 'system' 值按解析后模式判定（见 App 层 resolved mode 透传）

  const label = isDark ? t('appBar.toLight') : t('appBar.toDark'); // 图标表示「点击后将到达的模式」
  const tooltip = isDark ? `${t('appBar.toLight')} / Switch to light mode`
                         : `${t('appBar.toDark')} / Switch to dark mode`;

  return (
    <Tooltip title={tooltip} placement="bottom">
      <IconButton
        size="medium"
        aria-label={label}
        onClick={() => setThemeMode(isDark ? 'light' : 'dark')}
        sx={{ width: 36, height: 36, borderRadius: 1 }}
      >
        {isDark ? <LightModeOutlined fontSize="small" /> : <DarkModeOutlined fontSize="small" />}
      </IconButton>
    </Tooltip>
  );
}
```

交互要点：
- **图标语义 = 动作去向**（浅色下显示 DarkMode，点击进入深色），这是 MUI 官方模板与 Linear/Figma 的通行约定；aria-label 描述动作（「切换到深色模式」），不用 `aria-pressed`（两态动作按钮而非开关控件，动作命名对读屏更清晰）；
- 一击直达、无确认、无动画过渡要求（CSS 变量整组切换天然无中间帧；禁止给全局加 300ms 颜色 transition，会产生「彩色拖影」）；
- **不设持久 selected/tint 底**（Phase 1↔2 评审决议）：本按钮是瞬时动作按钮——图标表示「动作去向」、aria-label 描述「动作结果」，不存在「未选中态」；若加 `--vs-bg-selected` 持久底会与图标语义冲突（如暗色下「太阳图标 + 选中底」会被读成「浅色已选中」，而实际语义是点击后进入浅色），且与同区同规格的语言按钮（无持久底）不一致。hover/焦点态按 §3.4 用 `--vs-bg-hover` + focus-ring。未来若要改做显式两态开关（表示当前模式而非去向），需同步换成 `aria-pressed` + 常亮图标，本期不做；
- 持久化由 settingsStore persist 自动完成，无额外代码。

### 3.4 AppBar 右区布局排序（56px 冻结约束下）

**线框要点（右区，从左到右）：**

```
┌─ AppBar 56px ───────────────────────────────────────────────────────────────────────┐
│ ◆ VisionStudio 视觉工作台   [●视觉库就绪][●推理：WebGPU]   [项目选择器 ▾] │ ☾ │ 文A │ │
│   h4 600 / 图标--vs-primary      tint Chip(24px)         min160·max240  36px  36px   │
│                                    ↑ 状态信息区              ↑ 上下文区   ↑ 偏好区     │
└──────────────────────────────────────────────────────────────────────────────────────┘
                                     16px │ ←8px→ 分隔线1×20 ←8px→ 8px 间距
```

| 项 | 规格 |
|---|---|
| 排序依据 | 「信息 → 上下文 → 偏好」三段式：状态 Chip 是被动信息（靠左贴应用名）；ProjectPicker 是工作对象切换（居中，点击频率最高、目标最大）；主题/语言是全局低频偏好（最右，Figma/Linear/GitHub 惯例位），**新增控件放最右可把对现有肌肉记忆的干扰降到零** |
| 主题/语言按钮 | IconButton 36×36（Phase 1 §5.5 图标按钮命中区），radius md(8)，图标 fontSize small(20)，颜色 `--vs-text-secondary`，hover 底 `--vs-bg-hover` + 图标 `--vs-text-primary` |
| 分隔线 | 两按钮组与 ProjectPicker 之间：1px 竖线，高 20px，色 `--vs-divider`，左右各 8px 间距（视觉分组，符合接近性原则） |
| 垂直居中 | 所有元素在 56px 内居中：按钮上下留白 (56−36)/2 = 10px，无需额外 padding |
| 间距节奏 | 右区 `gap: 1`（8px）；状态 Chip 与 ProjectPicker 之间维持现有 `spacing 1`；最右内边距 16px |

**响应式降级策略（新增两按钮后右区变宽，预算约束）：**

| 断点 | 策略 |
|---|---|
| ≥1200px | 全量：双 Chip + Picker(160–240) + 分隔线 + 双按钮，右区总宽 ≈ 90+84+240+1+72+间距 ≈ 540px，安全 |
| 900–1200px | Picker `maxWidth: 200`；其余不变 |
| 600–900px（sm–md） | **隐藏 cv/ort 状态 Chip**（信息可从运行 toast 获知，低损降级）；Picker `minWidth: 140`；双按钮保留（偏好入口不可消失，Nielsen「系统状态可见」由 toast 兜底） |
| <600px（xs） | Picker `minWidth: 120, flex: 1`；双按钮保留；应用名 `noWrap` 截断（现状已有） |

> 两阶段降级均为**隐藏而非换布局**——56px 单行 AppBar 不折行、不出滚动条，这是硬约束。

---

## 4. 无障碍清单

### 4.1 对比度（引用 Phase 1，Phase 2 只做验证点）

- [ ] 文本对比度按 Phase 1 P3 执行：正文 ≥ 7:1、次要 ≥ 4.5:1、UI 图形（图标）≥ 3:1——新增按钮图标用 `--vs-text-secondary`（light `#475467` ≈ 7.5:1 / dark `#9aa4b8` ≈ 7:1），达标；
- [ ] 语言 Menu 选中态：`--vs-bg-selected` 底上主色文字 ≥ 4.5:1（light `#2456e6` on `rgba(36,86,230,0.08)`≈白底达标；dark `#5c8dff` on `rgba(92,141,255,0.16)` 按 Phase 1 已验证 ≥ 4.5:1）；
- [ ] 焦点环：两按钮键盘 focusVisible 显示 Phase 1 focus-ring（3px 主色环），不删除 MUI 默认 outline 之外不另造；
- [ ] 状态不仅靠颜色：语言当前项有 Check 图标 + `aria-selected`；主题当前态由图标形状（月亮/太阳）区分，不依赖色相。

### 4.2 可访问名与键盘（新增控件）

- [ ] `aria-label` 全部经 `t()` 本地化（zh: `切换语言` / `切换到深色模式`；en 对应英文），无硬编码双语串进读屏；
- [ ] 语言按钮：`aria-haspopup="menu"` + `aria-expanded` 动态；Menu 项 `selected` 语义；
- [ ] 主题按钮：aria-label 描述**动作结果**而非当前状态；
- [ ] 全键盘可达：两按钮 + Menu 全程 Tab/Enter/Esc/↑↓ 可操作（MUI 原生，验收时人工过一遍）；
- [ ] `<html lang>` 随 locale 同步（`zh-CN`/`en-US`），初始 index.html 静态 `lang="zh-CN"`；
- [ ] Tooltip 文案与 aria-label 同源（tooltip 为双语可见文本，aria 为单语，互不干扰）。

### 4.3 e2e 兼容策略（零改动红线）

1. **默认 locale = `zh-CN`**：settingsStore 初始值 + migrate 缺省均回 zh-CN → 任何现有 e2e 环境首帧即中文，选择器行为与今天完全一致。
2. **可访问名走 `t()` 且 zh-CN 值逐字节一致**：`getByRole('button', { name: '新建项目' })`、`getByLabel('项目选择器')`、`getByLabel('项目名称')`、`getByRole('link', { name: '工具流画布' })`、`getByText('阈值分割')` 等命中的都是 aria-label/可见文本——这些值迁移进字典后 **zh-CN 值不变**，命中不变。
3. **e2e 冻结键清单（zh-CN 值 ❄ 不可改，改动必须同步 e2e 并评审）**：

| 冻结 zh-CN 值 | i18n key | e2e 触点 |
|---|---|---|
| `新建项目` | `projects.create` | helpers.createProject / usecases |
| `创建` | `projects.confirmCreate` | helpers.createProject |
| `项目名称` | `projects.nameLabel` | getByLabel |
| `项目选择器` | `projects.pickerAria` | helpers.projectPicker getByLabel |
| `选择图像` | `images.pick` | helpers.uploadImage |
| `关闭` | `common.close` | 灯箱/预览关闭按钮 |
| `工具流画布` | `sidebar.nav.pipeline` | getByRole link |
| `画布为空` / `画布为空，请先添加工具块` | `pipeline.emptyTitle` / `pipeline.emptyCanvasHint` | 空态断言 |
| `结果预览` / `清空画布` / `运行整条流水线` | `pipeline.resultStrip` / `pipeline.clearCanvas` / `pipeline.runAll` | 断言与点击 |
| `待运行/运行中/完成/失败/已取消` | `pipeline.state.*` | 节点状态断言（`完成`） |
| 8 个工具名（`阈值分割` 等） | `tools.{kind}.name` | addTool / 节点过滤 |
| `暂无项目` / `请先选择或创建项目` | `projects.empty` / `projects.notSelected` | 空态断言 |
| `矩形标注` / `删除标注 {label}` | `annotate.tool.rect` / `annotate.deleteAria` | 标注用例 |
| `删除项目 {name}` / `删除` | `projects.deleteAria` / `common.delete` | 删除用例 |

4. **新增控件不进 e2e 依赖**：主题/语言按钮的 aria-label 是新值，现用例不引用；建议 Phase 3 末尾**追加**一条可选用例（切到 en 断言导航为 `Projects`、再切回 zh 断言恢复，并断言刷新后 locale 保持）——不阻塞本期验收。
5. 防回归护栏（低成本）：在 zh-CN.ts 冻结键上方加注释块标记 ❄ 清单，code review 按 §5.2 表核对；不新增测试基建。

---

## 5. 文件改动清单（局部化边界）

### 5.1 新增（6 文件）

| 文件 | 职责 |
|---|---|
| `src/shared/i18n/types.ts` | Locale/ThemeMode/TranslationParams/FlattenKeys 纯类型 |
| `src/shared/i18n/locales/zh-CN.ts` | 中文字典（真值，含 tools 平行字典，❄ 冻结值） |
| `src/shared/i18n/locales/en-US.ts` | 英文字典（DeepSame 强制同构） |
| `src/shared/i18n/index.ts` | flatten + translate/t/useTranslation/useToolText/LOCALES |
| `src/app/Layout/ThemeToggle.tsx` | 主题切换按钮 |
| `src/app/Layout/LanguageMenu.tsx` | 语言切换按钮 + Menu |

### 5.2 修改（5 文件，均为「只加不改」或机械替换）

| 文件 | 改动 |
|---|---|
| `src/shared/contracts/stores.ts` | SettingsStore 增补 4 成员（v1.2 注记，其余接口不动） |
| `src/shared/stores/settingsStore.ts` | 新增 locale/themeMode 字段与 action、version 2、partialize、migrate |
| `src/shared/constants/messages.ts` | MESSAGES 改 getter 薄包装、模板函数改 t()（调用点零改动） |
| `src/app/App.tsx` | ThemeManager 双主题化（createVsTheme + data-vs-theme）+ html lang effect |
| `src/app/Layout/AppBar.tsx` | 右区排序调整 + 挂载两按钮 + cvChip/ortChip 文案走 t |

### 5.3 Phase 3 逐文件替换清单（文案消费点，机械替换）

`Sidebar.tsx`（NAV_ITEMS label 走 t）· `ProjectPicker.tsx`（EMPTY_LABEL/title/aria）· `ProjectsPage/NewProjectDialog/ProjectCard.tsx` · `ImagesPage/UploadZone/Lightbox/ThumbCell.tsx` · `ToolPalette/ParamPanel/Toolbar/NodeCard/nodeTitle/PreviewDialog/PipelineWorkbench.tsx`（含 §2.7 工具文案解析）· `AnnotatePage/LabelBar/AnnotationList.tsx` · `shared/errors.ts` 与 `shared/components/ConfirmDialog.tsx`（默认按钮文案）· `features/images/fsAccess.ts`（类型描述）· `index.html`（lang 属性确认）。

### 5.4 明确不动

`src/domain/**`（含 8 个工具文件、registry、executor 运行逻辑）· `src/engine/**` · `src/persistence/**` · `e2e/**` · Phase 1 的 `tokens.ts`/`theme.ts` 色值（theme.ts 仅按 §2.5 接线方式被 App 消费）。

---

## 6. 验收清单（Phase 3 联验 + QA 用）

**语言切换**
- [ ] AppBar 语言按钮 → Menu 两项，当前项打勾；点击另一语言后**无刷新**全界面切换：Sidebar 四项、AppBar 应用名/Chip、ProjectPicker 占位、四页标题与空态、新建项目对话框、ParamPanel 字段与 select 选项、ToolPalette 名称/分组/Tooltip、NodeCard 标题与状态、Toolbar 按钮与 Tooltip、ConfirmDialog、Lightbox；
- [ ] 切换后新触发的 toast / 错误提示为新语言（如删项目确认→确认后 toast 为新语言）；
- [ ] `<html lang>` 同步更新；
- [ ] Menu 内语言名恒为原生书写（简体中文 / English），zh 界面下也能认出 English 项（误切自救）；
- [ ] 缺 key 不白屏：DEV 控制台告警 + 回退中文（人为删一条 en key 验证）。

**主题切换**
- [ ] 一击切换无闪烁；画布专项：网格点/连线/节点卡/MiniMap/Controls/Handle 双主题正确（Phase 1 §6.1 对照表）；
- [ ] 滚动条与原生表单控件随 `color-scheme` 切换；
- [ ] 暗色下抽查可读性：`text.secondary` on paper ≥ 7:1；Chip tint 文字可读；焦点环可见；两新增按钮图标 ≥ 3:1；
- [ ] 亮暗各截图存档（AppBar / 项目页 / 画布含运行态节点 / 标注页 / 对话框 / 语言 Menu 打开态，共 12 张基线）。

**持久化**
- [ ] 切语言 + 切暗色 → 刷新页面：两者保持（localStorage `settings` 键 version 2）；
- [ ] 用 v1 旧数据（预置无 locale/themeMode 的 localStorage）加载：回退 zh-CN + light，无报错；
- [ ] preferWebGPU/lastProjectId/lastLabel 等既有字段行为不变（回归）。

**e2e 与质量门**
- [ ] `npm run test:e2e` 全绿、零用例改动；
- [ ] `npm run typecheck` / `npm run lint` 通过（en-US 字典少 key/多 key 应在 typecheck 期报错——故意删一条验证编译拦截）；
- [ ] 双语言全量打包：dist 体积增量 ≤ 15KB（gzip ≤ 7KB），无新增运行时请求；
- [ ] `grep -r "MESSAGES\." src/` 归零后 messages.ts 删除（或标 deprecated）。

---

## 7. 高风险交互与降级方案

| # | 风险 | 影响 | 降级/规避 |
|---|---|---|---|
| R1 | 语言切换时部分组件未订阅 locale（遗漏 useTranslation） | 该组件文案滞留旧语言 | 迁移即改订阅（第 2 步逐文件）；验收清单逐界面过；兜底：切语言同时更新 `<html lang>` 便于发现 |
| R2 | React Flow 节点卡文本不刷新 | 画布内旧语言 | NodeCard 作为自定义节点组件内部调用 useTranslation 即可正常重渲染（ReactFlow 渲染的是 React 组件树）；验收专项勾选 |
| R3 | 已显示 toast 在切换后仍是旧语言 | 3.5 秒内观感不一致 | 接受：toast 短生命周期，且语言切换属低频操作；不做「切语言清空 toast」的过激方案 |
| R4 | persist hydrate 时序导致首帧闪错主题 | 暗色用户每次刷新白闪 | zustand + localStorage 同步 hydrate，store 创建于首渲染前；**禁止**把 themeMode 恢复放进 useEffect；验收含「暗色刷新无白闪」 |
| R5 | tools 平行字典与 schema 漂移（改 schema 忘改字典） | 英文缺项 | 回退链兜底（回退 schema 中文，不白屏）；约定：工具 schema 变更 PR 必须同步 tools 字典（review 检查项） |
| R6 | e2e 文案被顺手「优化」 | e2e 大面积红 | §4.3 冻结表 ❄ 标注进 zh-CN.ts 注释 + code review 核对；zh-CN 默认语言是第一道保险 |
| R7 | 'system' 主题态无 UI 入口但类型存在 | 状态不可达的困惑 | 文档明示：本期 UI 只产 light/dark；'system' 供后续版本暴露（theme 层解析已就绪，App.tsx 的 matchMedia 逻辑已写好） |
| R8 | en-US 下长文案撑破布局（英文普遍比中文长 30–60%） | 按钮溢出/换行 | AppBar 元素定宽/截断策略（§3.4 响应式）；ParamPanel label 允许两行；Dialog 按钮右对齐 flex-wrap；验收清单要求 en 下过一遍四页 |

---

## 8. 与 Phase 1 / Phase 3 的接口对齐

- **Phase 1 交付消费**：`createVsTheme(mode)`、`--vs-*` 变量与 `data-vs-theme` 机制、36px 图标按钮/focus ring/tint Chip 规格全部照用；本文新增的 settingsStore.themeMode **取代** Phase 1 预留的「uiStore.themeMode」字样（Phase 1 注明交互细节由 Phase 2 定，偏好类状态归 settingsStore 持久化更合理，uiStore 保持运行时瞬态职责不变）。
- **给 Phase 3 的开工顺序建议**：① i18n 四文件 + settingsStore v2（含契约增补）→ ② messages.ts 薄包装（非 React 点立即双语）→ ③ App.tsx ThemeManager + AppBar 两按钮 → ④ 逐文件替换（§5.3 顺序）→ ⑤ 验收清单联验。每步可独立提交、独立回归 e2e。
