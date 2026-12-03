# 增量架构设计 v1.3：图像源实体与多项目上下文修正

> 文档性质：`vision-studio` 增量架构设计 + 任务分解，交给工程师直接实现。
> 输入：`docs/PRD-source-increment.md`（许清楚）+ 现有源码逐文件核实。
> 契约基线：`types.ts` v1.0、`contracts/stores.ts` v1.1/v1.2、`contracts/persistence.ts`、`db.ts` schema v1。
> 本轮所有冻结契约修改均按 **v1.3 版本化流程**（文件头写版本号 + 理由 + 逐项变更）执行，禁止静默改动。

---

## Part A · 系统设计

### 1. 实现方案与选型

#### 1.1 核心难点与结论

| 难点 | 结论（本节展开） |
| --- | --- |
| 在哪一层做「源实体」 | 三处同时落：**领域类型** `ImageSource` 进 `shared/types.ts`；**持久化** 新建 `imageSources` store + `images.sourceId` 索引；**状态层** 新建 `useSourceStore`。不是图片列表的别名。 |
| 老库怎么升 | DB v1→v2：`upgrade(db, oldVersion, newVersion, tx)` 分版本分支；**单事务**建 store/索引 + 回填默认源；幂等靠"先查再建"；异常由 `getDb` 统一 `toPersistenceError` 归一化。 |
| 当前项目谁说了算 | **唯一权威 = `projectStore.currentId`**。`settingsStore.lastProjectId` 降级为"偏好/恢复用"，除 `init()` 外任何功能路径禁止读取。 |
| 运行输入怎么兼容 | 显式 `inputSourceId`/`inputImageId` **优先**；未显式选时回退 `imageStore.selectedId`；再无则空态提示。`runningImageId`（v1.1）仍是引擎实参/overlay 参考系快照，两者严格对齐。 |
| 两级导航不阻断老路径 | 图片列表保持**项目级全量**加载，`sourceId` 过滤只发生在 UI 派生层；未显式选源时默认源自动选中，上传落默认源 → UC-03 原样跑通。 |
| 冻结文件怎么改 | `types.ts` / `contracts/stores.ts` / `contracts/persistence.ts` / `db.ts` 文件头追加 v1.3 版本块，逐项列出【新增】【修改】【不变】。 |

#### 1.2 「源实体」落点（关键决策）

采用"**领域类型 + 独立 store + 图片外键**"三层，而非 alias：

- `ImageAssetMeta` 新增必填字段 `sourceId: ImageSourceId`（v1.3）。图片对源**多对一**；迁移保证历史图片全部有值。
- `ImageSource` 新增 `isDefault: boolean`（v1.3）。**比 PRD 默认假设更强的一条理由**：默认源"可重命名"，因此不能用 `name === '默认图像源'` 判定默认身份（改名后失效，切到 en-US 后文案也变）；必须有一个与名称无关的不可变标记，用于①禁止删除②上传兜底③迁移幂等。
- `ProjectStats` **不改**（冻结字段）。SRC-10 是 P1 且"可选"，每源图片数由 UI 基于已加载的 `images` 按 `sourceId` 计数派生，零额外 IDB 查询、零冻结改动。
- `ErrorCode` **不改**（冻结 17 枚举）。空名/源不存在/默认源删除被拒 → 复用 `INVALID_PARAMS`（`detail` 写具体原因）；项目不存在 → `PROJECT_NOT_FOUND`。不新增错误码。

#### 1.3 DB v1→v2 迁移策略与升级时序

`DB_VERSION: 1 → 2`（`db.ts` v1.3）。`upgrade` 内按 `oldVersion` 分支：

```
openDB(DB_NAME, 2, {
  upgrade(db, oldVersion, newVersion, tx) {
    if (oldVersion < 1) { /* 原 5 个 store 全量创建：全新安装路径 */ }
    if (oldVersion < 2) {
      const sources = db.createObjectStore('imageSources', { keyPath: 'id' });
      sources.createIndex('projectId', 'projectId');
      tx.objectStore('images').createIndex('sourceId', 'sourceId');
      // 幂等回填：先按 projectId 查默认源，没有才建；再遍历该项目的无 sourceId 图片补齐
    }
  }
})
```

- **升级时序**：`getDb()` 是唯一入口；`openDB` 触发 versionchange 事务 → 建 store/index → 收集 `projects` ∪ `images.projectId` 的去重集合 → 每个项目建/复用默认源 → 游标回填图片 `sourceId` → 事务提交 → 各模块正常查询。
- **幂等**： upgrade 由 IndexedDB 保证每个版本只跑一次；额外在回填前用 `sources.index('projectId').getAll(pid)` + `isDefault` 判定，避免"失败重试/并发标签页"产生双默认源。不改任何图片 `id`、`createdAt`。
- **事务红线**：回填全程只用 `tx` 发出的 idb 请求并 `await` 它们；**不得**在 upgrade 里 `await` 定时器/Promise.resolve，否则事务自动关闭。
- **失败兜底**：`openDB` 失败 → `getDb` 的 `.catch` 把 `dbPromise` 置 null（允许重试）并 `throw toPersistenceError(error)`（v1.3 修改点：原为无条件 `errStorageUnavailable`），配额错误正确映射为 `QUOTA_EXCEEDED`；`db.ts` 顶部去掉因此不再使用的 `errStorageUnavailable` import（`noUnusedLocals`）。

#### 1.4 上下文权威源

| 字段 | 定位 | 允许读取方 |
| --- | --- | --- |
| `projectStore.currentId` | **当前项目唯一权威**，由 `selectProject` 同步写入 | 所有页面/组件/UI 守卫 |
| `imageStore` 内 `lastLoadedProjectId`（模块级） | 图像列表实际归属，由 `loadForProject(id)` 写入；`uploadFiles`/`removeImage` 用它取归属并做竞态丢弃 | 仅 store 内部 |
| `pipelineStore.projectId`（v1.1） | 画布落库归属，由 `loadForProject(graph,id)` 显式写入 | 仅 pipeline store |
| `settingsStore.lastProjectId` | **仅偏好持久化 + `init()` 恢复** | `projectStore.init()` 独占；其他位置一律删除读取 |

具体修改：`ImagesPage` 不再订阅 `lastProjectId`，改读 `projectStore.currentId`；`UploadZone` 删除 `settingsStore` import 与守卫（交给 store 统一提示）；`useImageStore.uploadFiles/removeImage` 从 `lastProjectId` 改为 `lastLoadedProjectId` / 图片记录自身的 `projectId`。

#### 1.5 运行输入权威（兼容硬约束）

```
Toolbar.requireImageId():
  explicit = pipelineStore.inputImageId
  if explicit 有效(在 images 内 && 若 inputSourceId 非空则 sourceId 匹配) → 用 explicit
  else fallback = imageStore.selectedId
  if fallback 有效(在 images 内) → 用 fallback        // UC-04/UC-07/full-workflow 生命线
  else toast(pipeline.needImage) → null
→ setRunningImageId(id)  ← 引擎实参 & overlay 参考系，与上面完全一致
```

- `setRunning(true)` 的兜底快照同步改为 `inputImageId ?? selectedId`（行为注记，签名不变）。
- `loadForProject` 把 `inputSourceId/inputImageId` 复位为 `null`（切项目后显式选择清空）。
- 删除源时若显式输入的 `sourceId` 命中被删源 → `setRunInput(null,null)`；同时清 `imageStore.selectedId`。

---

### 2. 文件清单

> 路径相对项目根。标记：`新增` / `修改` / `仅类型`（仅类型 = 只动类型/注释契约，零运行时逻辑）。

#### T01 契约与数据库底座
| 文件 | 职责 | 标记 |
| --- | --- | --- |
| `src/shared/types.ts` | 新增 `ImageSourceId`/`ImageSourceKind`/`ImageSource`；`ImageAssetMeta` 加 `sourceId`；文件头 v1.3 版本块 | 仅类型 |
| `src/shared/contracts/stores.ts` | 新增 `ImageSourceStore`；`ImageStore.uploadFiles` 加 `sourceId?`；`PipelineStore` 加 `inputSourceId`/`inputImageId` + `setRunInput`；`ProjectStore.selectProject` 联动注记；v1.3 版本块 | 仅类型 |
| `src/shared/contracts/persistence.ts` | 新增源相关 API 声明；`putImage` input 加 `sourceId`；`importImages` 加 `sourceId`；v1.3 版本块 | 仅类型 |
| `src/persistence/db.ts` | `DB_VERSION=2`；`VisionStudioDB` 加 `imageSources` + `images.sourceId` index；`upgrade` v2 分支与回填；`getDb` catch 改 `toPersistenceError`；v1.3 版本块 | 修改 |

#### T02 持久化实现
| 文件 | 职责 | 标记 |
| --- | --- | --- |
| `src/persistence/sourceDb.ts` | 新建源 CRUD、`ensureDefaultSource`、级联删除、按源计数/列表 | 新增 |
| `src/persistence/imageDb.ts` | `putImage`/`importImages` 接收 `sourceId`；`toImageMeta` 带出 `sourceId`；新增 `listImagesBySource`/`countImagesBySource` | 修改 |
| `src/persistence/projectDb.ts` | `createProject` 同事务建默认源；`deleteProject` 级联 `imageSources` | 修改 |
| `src/persistence/index.ts` | barrel 透出新增 API | 修改 |

#### T03 状态层（store）
| 文件 | 职责 | 标记 |
| --- | --- | --- |
| `src/features/images/useImageStore.ts` | 上下文改权威源；`uploadFiles(files, sourceId?)`；`removeImage` 归属修正；删源后清理 | 修改 |
| `src/features/images/useSourceStore.ts` | 新 store：源列表、当前源、CRUD、级联删除联动、竞态丢弃 | 新增 |
| `src/features/pipeline/usePipelineStore.ts` | 显式输入字段 + `setRunInput`；`loadForProject` 复位；`setRunning` 快照优先级 | 修改 |
| `src/features/projects/useProjectStore.ts` | `selectProject` 联动 `useSourceStore.loadForProject`；`deleteProject` 清源上下文 | 修改 |
| `src/features/images/index.ts` | 导出新 store | 修改 |

#### T04 UI 与双语
| 文件 | 职责 | 标记 |
| --- | --- | --- |
| `src/features/images/ImagesPage.tsx` | 改读 `currentId`；两级布局（左源列表/右图片区）；按当前源过滤；四种空态；移除重复 load effect | 修改 |
| `src/features/images/UploadZone.tsx` | 去掉 `lastProjectId` 守卫；新增 `sourceId` prop 并传入 `uploadFiles` | 修改 |
| `src/features/images/SourceList.tsx` | 左侧源列表：新建/重命名/删除、每源计数、默认徽标、选中态 | 新增 |
| `src/features/images/SourceDialog.tsx` | 新建/重命名源对话框（空名校验） | 新增 |
| `src/features/pipeline/Toolbar.tsx` | `requireImageId` 三级优先；运行/取消/清空不动 | 修改 |
| `src/features/pipeline/RunInputSelector.tsx` | 顶部"源 ▾ / 图 ▾"选择器 + 空态引导 | 新增 |
| `src/shared/i18n/locales/zh-CN.ts` | 新增 `sources.*` 与少量 `pipeline.*`；❄ 冻结清单逐字节不动 | 修改 |
| `src/shared/i18n/locales/en-US.ts` | 镜像新 key（DeepSame 强制同构） | 修改 |

#### T05 集成与 E2E
| 文件 | 职责 | 标记 |
| --- | --- | --- |
| `e2e/source-usecases.spec.ts` | 源 CRUD、两级导航导入/选择、显式运行输入、切换/删除竞态 | 新增 |
| `e2e/legacy-migration.spec.ts` | 预置 v1 库 → 升级 v2 → 不丢图/不重复默认源/可运行 | 新增 |
| `e2e/helpers.ts` | 追加 `createSource`/`selectSource`/`seedV1Database` helper；冻结 helper 不改 | 修改 |

#### 明确不动
`src/shared/errors.ts`（错误码复用）· `src/shared/constants.ts` · `src/shared/constants/messages.ts` · `src/features/annotate/**` · `src/features/pipeline/{FlowCanvas,NodeCard,ParamPanel,PreviewDialog,ResultOverlay,ToolPalette,nodeTitle}.tsx/ts` · `src/domain/**` · `src/engine/**` · `e2e/usecases.spec.ts` · `e2e/full-workflow.spec.ts`。

---

### 3. 数据结构与接口

完整类图见 `docs/class-diagram.mermaid`。以下为**带版本标记**的 TS 接口片段（工程师按此实现）。

#### 3.1 `src/shared/types.ts` — v1.3

```ts
// 文件头追加：
// ── 契约版本 v1.3（图像源实体增量，主理人批准）─────────────────────
// 【新增】ImageSourceId / ImageSourceKind / ImageSource
// 【修改】ImageAssetMeta 新增必填 sourceId: ImageSourceId
// 【不变】ErrorCode（17 枚举，源相关错误复用 INVALID_PARAMS / PROJECT_NOT_FOUND）
//         其余全部类型逐字段不变。
// ─────────────────────────────────────────────────────────────────

export type ImageSourceId = ID;                                  // 【新增】

export type ImageSourceKind = 'folder' | 'gallery' | 'camera';   // 【新增】P0 只开放 folder/gallery；camera 预留枚举

export interface ImageSource {                                   // 【新增】
  id: ImageSourceId;
  projectId: ProjectId;
  name: string;
  kind: ImageSourceKind;
  /** 默认源标记：与 name 无关，可重命名、不可删除、上传兜底目标 */
  isDefault: boolean;
  /** ISO 8601 UTC */
  createdAt: string;
}

export interface ImageAssetMeta {
  id: ImageId;                 // 【不变】
  projectId: ProjectId;        // 【不变】
  sourceId: ImageSourceId;     // 【新增·必填】迁移保证所有存量图片有值
  fileName: string;            // 【不变】
  width: number; height: number; sizeBytes: number;             // 【不变】
  mimeType: string;            // 【不变】
  createdAt: string;           // 【不变】
  thumbWidth: number; thumbHeight: number;                      // 【不变】
}
```

> 所有 `ImageAssetMeta` 构造点必须同步补 `sourceId`：`imageDb.toImageMeta`（从 record 带出）、`imageDb.putImage`（从入参写入）、迁移回填（写 record）。

#### 3.2 `src/shared/contracts/stores.ts` — v1.3

```ts
// 文件头追加 v1.3 版本块（逐项见下）；v1.1/v1.2 既有块保留不动。

export interface ImageSourceStore {                              // 【新增·整接口】
  sources: ImageSource[];
  currentSourceId: ImageSourceId | null;
  status: LoadState;
  /** 项目切换时由 selectProject 调用；载入源列表并自动选中默认源 */
  loadForProject(projectId: ProjectId): Promise<void>;
  createSource(name: string, kind: ImageSourceKind): Promise<ImageSource>;
  renameSource(id: ImageSourceId, name: string): Promise<void>;
  /** 二次确认 + 级联；命中当前选中源时清图片选中态与运行输入 */
  deleteSource(id: ImageSourceId): Promise<void>;
  selectSource(id: ImageSourceId | null): void;
  clear(): void;
}

export interface ImageStore {
  images: ImageAssetMeta[];    // 【不变】仍是项目级全量
  selectedId: ImageId | null;  // 【不变】兼容回退的生命线
  status: LoadState;           // 【不变】
  upload: {...} | null;        // 【不变】
  loadForProject(projectId: ProjectId): Promise<void>;  // 【不变】
  /** 【修改】第二参数：目标源；省略时落项目默认源 */
  uploadFiles(files: File[] | FileList, sourceId?: ImageSourceId): Promise<void>;
  removeImage(id: ImageId): Promise<void>;  // 【不变签名，内部归属修正】
  selectImage(id: ImageId | null): void;    // 【不变】
  loadOriginalUrl/loadThumbUrl/clear        // 【不变】
}

export interface PipelineStore {
  // v1.1 字段全部【不变】：projectId / runningImageId / nodes / edges / states / running ...
  /** 【新增】显式运行输入：源 */
  inputSourceId: ImageSourceId | null;
  /** 【新增】显式运行输入：图 */
  inputImageId: ImageId | null;
  /** 【新增】成对设置（选源时 imageId 传 null） */
  setRunInput(sourceId: ImageSourceId | null, imageId: ImageId | null): void;
  loadForProject(graph: PipelineGraph, projectId: ProjectId): void; // 【签名不变·行为注记】复位显式输入
  setRunning(v: boolean): void;                                     // 【签名不变·行为注记】快照改 inputImageId ?? selectedId
  setRunningImageId(id: ImageId | null): void;                      // 【不变】
}

export interface ProjectStore {
  // 【全部不变】
  selectProject(id: ProjectId): Promise<void>; // 【行为注记】额外联动 useSourceStore.loadForProject(id)
}
```

#### 3.3 `src/shared/contracts/persistence.ts` — v1.3

```ts
// 文件头追加 v1.3 版本块。

// 【修改】入参加 sourceId
export declare function putImage(input: { projectId: ProjectId; sourceId: ImageSourceId; file: File }): Promise<ImageAssetMeta>;
// 【修改】新增 sourceId 参数（置于 files 之后、hooks 之前）
export declare function importImages(
  projectId: ProjectId, files: File[], sourceId: ImageSourceId,
  hooks?: {...},
): Promise<{ ok: ImageAssetMeta[]; failed: { file: File; error: AppError }[] }>;
export declare function listImageAssets(projectId: ProjectId): Promise<ImageAssetMeta[]>; // 【不变】

// ===== 以下全部【新增】(sourceDb.ts) =====
export declare function createSource(projectId: ProjectId, name: string, kind: ImageSourceKind, isDefault?: boolean): Promise<ImageSource>;
export declare function ensureDefaultSource(projectId: ProjectId): Promise<ImageSource>;
export declare function listSources(projectId: ProjectId): Promise<ImageSource[]>;
export declare function getSource(id: ImageSourceId): Promise<ImageSource | undefined>;
export declare function renameSource(id: ImageSourceId, name: string): Promise<ImageSource>;
/** 单事务级联：该源全部图片 + 缩略图 + 标注 + 源本体；默认源拒绝 */
export declare function deleteSourceCascade(id: ImageSourceId): Promise<{ imageIds: ImageId[] }>;
export declare function listImagesBySource(sourceId: ImageSourceId): Promise<ImageAssetMeta[]>;
export declare function countImagesBySource(sourceId: ImageSourceId): Promise<number>;
```

#### 3.4 DB v2 schema（`db.ts`）

```ts
export const DB_VERSION = 2; // 【修改】1 → 2
export interface VisionStudioDB extends DBSchema {
  projects:    { key: ProjectId;    value: Project;      indexes: { updatedAt: string } };          // 不变
  imageSources:{ key: ImageSourceId; value: ImageSource; indexes: { projectId: ProjectId } };       // 【新增】
  images:      { key: ImageId;       value: ImageRecord;
                 indexes: { projectId: ProjectId; projectId_createdAt: [ProjectId, string];
                            sourceId: ImageSourceId } };                                            // sourceId【新增】
  thumbs:      { key: ImageId;    value: ThumbRecord };  // 不变
  models:      { key: ModelId;    value: ModelRecord;    indexes: { projectId: ProjectId } };      // 不变
  annotations: { key: AnnotationId; value: Annotation;   indexes: { imageId: ImageId; projectId: ProjectId } }; // 不变
}
```

#### 3.5 类关系要点

- `Project` **1 — N** `ImageSource`（`ImageSource.projectId`）
- `ImageSource` **1 — N** `ImageAssetMeta`（`ImageAssetMeta.sourceId`），`ImageAssetMeta` 仍属 `Project`（双归属，冗余 `projectId` 保留，便于现有索引/统计零改动）
- `ProjectStore.selectProject` **联动** `PipelineStore` / `ImageStore` / `AnnotateStore` / `ImageSourceStore`（唯一联动入口）
- `SourceStore.deleteSource` **依赖** `ImageStore`（清选中）+ `PipelineStore`（清显式输入）
- `Toolbar` **消费** 三 store；`RunInputSelector` **写入** `PipelineStore.setRunInput`

---

### 4. 程序调用流程

完整可渲染版见 `docs/sequence-diagram.mermaid`（含 5 个流程段）。

#### ① 新建项目 → 默认源创建 → 上传图片到源

```mermaid
sequenceDiagram
  participant U as 用户
  participant P as ProjectStore
  participant PD as projectDb
  participant S as SourceStore
  participant I as ImageStore
  participant ID as imageDb
  U->>P: createProject("A线")
  P->>PD: createProject(name)
  PD->>PD: 事务[projects,imageSources]: put project + put default source
  PD-->>P: Project
  P->>P: selectProject(id)
  P->>S: loadForProject(id) (await)
  S->>S: listSources → 自动 selectSource(default)
  P->>I: loadForProject(id) (await)
  U->>I: uploadFiles(files, currentSourceId ?? undefined)
  I->>ID: ensureDefaultSource(projectId) 若未指定源
  I->>ID: importImages(projectId, files, sourceId)
  ID-->>I: ok[] / failed[]
  I->>ID: listImageAssets(projectId) 刷新（带 sourceId）
  I-->>U: 网格显示当前源图片
```

#### ② 切项目 → 各 store 联动与竞态丢弃

```mermaid
sequenceDiagram
  participant U as 用户
  participant P as ProjectStore
  participant PL as PipelineStore
  participant S as SourceStore
  participant I as ImageStore
  U->>P: selectProject(B)
  P->>P: currentId = B (同步写权威)
  P->>PL: loadForProject(graphB, B) 同步: projectId=B, 清显式输入
  P->>S: loadForProject(B) await
  Note over S: 模块级 lastLoadedSourceProjectId=B<br/>旧项目晚返回结果丢弃
  P->>I: loadForProject(B) await
  Note over I: lastLoadedProjectId=B<br/>同项目保留 selectedId，跨项目清空
  U->>P: selectProject(A) (快速连续切换)
  P->>P: currentId = A
  P->>I: loadForProject(A) await
  I-->>P: A 列表就绪 (B 的迟到结果被丢弃)
  Note over P,I: 最终列表与选中态均属于最后选中的 A
```

#### ③ 画布显式选源 + 选图 → 运行

```mermaid
sequenceDiagram
  participant U as 用户
  participant RS as RunInputSelector
  participant PL as PipelineStore
  participant I as ImageStore
  participant T as Toolbar
  participant E as EngineClient
  U->>RS: 选源 S2
  RS->>PL: setRunInput(S2, null)
  U->>RS: 选图 img7 (S2 下)
  RS->>PL: setRunInput(S2, img7)
  U->>T: 点击「运行整条流水线」
  T->>T: requireImageId()
  T->>PL: 读 inputImageId=img7 (有效：在 images 内且 sourceId=S2)
  T->>PL: setRunningImageId(img7) + setRunning(true)
  T->>E: runPipeline(graph, img7, onNodeState)
  Note over T: 未显式选择时回退 imageStore.selectedId<br/>仍无则 toast(pipeline.needImage)
```

#### ④ 删源级联

```mermaid
sequenceDiagram
  participant U as 用户
  participant S as SourceStore
  participant UI as UiStore
  participant SD as sourceDb
  participant I as ImageStore
  participant PL as PipelineStore
  participant PJ as ProjectStore
  U->>S: deleteSource(S2)
  S->>UI: confirm(sources.deleteConfirm{name,count})
  UI-->>S: true
  S->>SD: deleteSourceCascade(S2)
  SD->>SD: 事务[imageSources,images,thumbs,annotations]:<br/>游标删图+缩略图+标注 → 删源
  SD-->>S: { imageIds:[img7,...] }
  S->>PL: 若 inputSourceId===S2 → setRunInput(null,null)
  S->>I: 若 selectedId ∈ imageIds → selectImage(null)
  S->>S: 重载 sources / 重选默认源
  S->>PJ: refreshStats(projectId)
  Note over S,SD: isDefault===true 时拒绝删除 → INVALID_PARAMS
```

#### ⑤ v1 老库升级

```mermaid
sequenceDiagram
  participant A as App(init)
  participant G as getDb
  participant IDB as IndexedDB v1
  participant UPG as upgrade(v1→v2)
  participant PJ as ProjectStore
  participant S as SourceStore
  A->>G: getDb()
  G->>IDB: openDB(name, 2)
  IDB->>UPG: upgrade(db, oldVersion=1, tx)
  UPG->>UPG: createObjectStore(imageSources) + index(projectId)
  UPG->>UPG: images.createIndex(sourceId)
  UPG->>UPG: 收集 projects ∪ images.projectId 去重
  loop 每个 projectId
    UPG->>UPG: 先查 isDefault 源：无则建"默认图像源"
    UPG->>UPG: 游标回填该项目无 sourceId 的图片
  end
  IDB-->>G: 事务提交，v2 就绪
  G-->>A: db
  A->>PJ: init() → selectProject(lastId)
  PJ->>S: loadForProject → 列出默认源
  Note over G: 任一异常 → dbPromise=null + toPersistenceError<br/>配额错映射 QUOTA_EXCEEDED
```

---

### 5. 待明确事项（均已给默认决策，不阻塞开工）

| # | 事项 | 默认决策 | 理由 |
| --- | --- | --- | --- |
| 1 | 默认源如何标识 | 加 `isDefault: boolean`，不用名称判断 | 默认源可重命名 + en-US 文案不同，名称不可靠 |
| 2 | 每源图片数放哪 | UI 派生，不改 `ProjectStats` | 冻结字段，SRC-10 为 P1 可选 |
| 3 | `sourceId` 必填还是可选 | 必填 | 迁移保证存量有值；可选会让"悬空图片"静默通过 |
| 4 | 源级 `listImagesBySource` 是否用于 UI | **不用于主网格**；主网格用项目级 `images` 派生过滤 | 保留 UC-03 老路径 + 避免额外 IDB 往返与竞态；API 仍提供供下游使用 |
| 5 | 无项目时上传守卫 | 收口到 `ImageStore.uploadFiles`（`lastLoadedProjectId===null` → toast）；`UploadZone` 删守卫 | 单一守卫点，避免 UI 读偏好造成误判 |
| 6 | 删除源时显式输入命中 | `setRunInput(null,null)` + 清 `selectedId` | PRD SRC-02 明确要求 |
| 7 | 新建项目默认源创建位置 | `projectDb.createProject` 同事务内建 | 原子性；避免"项目建成但无源"的中间态 |
| 8 | `camera` 源 | 仅枚举值，UI 不暴露入口 | PRD 默认假设 1 |
| 9 | E2E 新用例是否改老文件 | **不改** `usecases.spec.ts` / `full-workflow.spec.ts`，只新增 | 冻结可访问名零风险 |

---

## Part B · 任务分解

### 6. 依赖包列表

**无新增第三方依赖。** 复用既有：`idb` / `zustand` / `@mui/material` / `@mui/icons-material` / `nanoid`（经 `newId()`）/ 自研 i18n（`useTranslation` / `t`）。所有新增能力用现有 API 表达即可。

### 7. 任务列表（按依赖排序）

> **并行策略**：T01 一次性把全部新增接口签名冻结进 `contracts/*` 与 `types.ts`；T02 / T03 / T04 都**只依赖 T01**，可三路并行开发（各自按契约签名编码，集成发生在 T05）。仅 T01 与 T05 是串行卡点。

#### T-SRC-01 · 契约冻结 v1.3 + DB v2 底座（P0，串行最先）
- **文件**：`src/shared/types.ts`、`src/shared/contracts/stores.ts`、`src/shared/contracts/persistence.ts`、`src/persistence/db.ts`
- **依赖**：无
- **职责**：按 §3.1–3.4 逐项写入版本块与类型/签名；`DB_VERSION=2`、`VisionStudioDB` 扩展、`upgrade` v2 分支与幂等回填；`getDb` catch 归一化改造。
- **验收点**：
  - 四个文件头均有 v1.3 版本块，逐项列出【新增】【修改】【不变】；
  - `ErrorCode` 仍 17 枚举、`ProjectStats` 字段未动；
  - `DB_VERSION===2`；新库/老库升级两条分支都存在；upgrade 内无 `await` 非 idb Promise；
  - `tsc --noEmit` 在"实现尚未落地"阶段允许因引用缺失报错，但契约文件自身无语法错误。

#### T-SRC-02 · 持久化源实体实现（P0，依赖 T01，可与 T03/T04 并行）
- **文件**：`src/persistence/sourceDb.ts`（新）、`src/persistence/imageDb.ts`、`src/persistence/projectDb.ts`、`src/persistence/index.ts`
- **依赖**：T-SRC-01
- **职责**：§3.3 全部函数；`createProject` 同事务建默认源；`deleteProject` 级联 `imageSources`；`putImage`/`importImages` 带 `sourceId`；barrel 导出。
- **验收点**：
  - `deleteSourceCascade` 用单事务覆盖 4 个 store，默认源抛 `INVALID_PARAMS`；
  - `ensureDefaultSource` 幂等（重复调用返回同一条）；
  - 空名 → `INVALID_PARAMS`；查询错误经 `toPersistenceError`；
  - 批量/级联写均合并进单事务，无循环单条写（红线）。

#### T-SRC-03 · 状态层与上下文权威收口（P0，依赖 T01，可并行）
- **文件**：`src/features/images/useImageStore.ts`、`src/features/images/useSourceStore.ts`（新）、`src/features/pipeline/usePipelineStore.ts`、`src/features/projects/useProjectStore.ts`、`src/features/images/index.ts`
- **依赖**：T-SRC-01
- **职责**：§1.4/§1.5；新 store 的竞态 token；三处 `lastProjectId` 读取清零；删源联动清理。
- **验收点**：
  - `grep settingsStore.lastProjectId` 在 images/pipeline 两 feature 中为 0 命中（`useProjectStore.init` 除外）；
  - 快速连续切 A→B→A 后 `images`/`currentSourceId`/`selectedId` 属于 A；
  - 未显式选输入时 `requireImageId` 命中 `selectedId`（跑通 UC-07/full-workflow）；
  - `loadForProject` 复位显式输入；`setRunning(true)` 快照优先显式输入。

#### T-SRC-04 · UI 两级导航 + 显式输入选择器 + 双语（P0，依赖 T01，可并行）
- **文件**：`ImagesPage.tsx`、`UploadZone.tsx`、`SourceList.tsx`（新）、`SourceDialog.tsx`（新）、`Toolbar.tsx`、`RunInputSelector.tsx`（新）、`zh-CN.ts`、`en-US.ts`
- **依赖**：T-SRC-01
- **职责**：左侧源列表/右侧图片网格；空态四种；顶部运行输入选择器；新文案双语；主题走 `--vs-*`。
- **验收点**：
  - **冻结可访问名逐字节未改**（§8 清单），新增控件 aria-label 用新 key 且不与冻结名同值；
  - UC-03 路径（直接 #/images → 选择图像 → 缩略图 → 灯箱开关）无需先建源仍通过；
  - `zh-CN` 的 ❄ 注释块与冻结键值不变，新 key 在 en-US 全部镜像（`DeepSame` 编译通过）；
  - 新组件无硬编码颜色，明暗主题冒烟通过。

#### T-SRC-05 · 集成联调与 E2E（P0，依赖 T02/T03/T04）
- **文件**：`e2e/source-usecases.spec.ts`（新）、`e2e/legacy-migration.spec.ts`（新）、`e2e/helpers.ts`（追加 helper）
- **依赖**：T-SRC-02、T-SRC-03、T-SRC-04
- **职责**：源 CRUD、两级导航导入/选择、显式选源选图运行、快速切换/删除竞态、v1→v2 升级（预置 v1 数据后 reload）。
- **验收点**：
  - 既有 10 条 E2E **全绿且零修改**（尤其 UC-04 / UC-07 / full-workflow）；
  - 新增用例全绿：`typecheck` / `lint` / `build` 通过；
  - 升级用例断言：图片数不减、默认源恰好 1 条、图片 id 不变、可运行。

### 8. 共享知识 / 跨文件约定

1. **命名**：ID 一律 `newId()`（nanoid 12）；时间一律 `nowIso()`（ISO 8601 UTC）；源 id 类型 `ImageSourceId`，字段名统一 `sourceId` / `currentSourceId` / `inputSourceId`。
2. **字段口径**：`images` 永远项目级全量；源过滤只在 UI 派生；`selectedId` 是"图像源页点选留下"的兼容态，**任何路径不得清空它**（除非图被删或跨项目切换）；`runningImageId` 是引擎实参快照，不得改用当前选中图尺寸。
3. **错误码复用**：`ErrorCode` 冻结 17 枚举不变。空名 / 源不存在 / 默认源删除被拒 → `INVALID_PARAMS`（`detail` 写具体原因，UI 只显示 `message`）；项目不存在 → `PROJECT_NOT_FOUND`；配额 → `QUOTA_EXCEEDED`（`toPersistenceError` 自动映射）。
4. **防竞态手法**：每个"按项目加载"的 store 用**模块级 `lastLoaded*ProjectId` token**；异步返回后先比对 token，不等则丢弃（现有 `useImageStore` 已有此范式，新 store 照抄）。`selectProject` 是唯一联动入口，`loadForProject` 调用顺序：`pipelineStore`（同步）→ `sourceStore`（await）→ `imageStore`（await）→ `annotateStore.resetForProject`。删除场景下"删除获胜"：写 projects/graph 前先读，项目已不存在则静默结束（现有 `writeGraph` 范式）。
5. **事务红线**：持久化层是全应用唯一 IndexedDB 入口；批量写与级联写合并进单事务；写 projects 先读改写整对象；upgrade 只 await idb 请求。
6. **i18n key 规范**：新命名空间 `sources.*`（点分小驼峰），插值 `{name}` / `{count}`；React 组件用 `useTranslation()`，store/非 React 用全局 `t()`；新增 key 必须同时写入两字典（`DeepSame` 强制同构）；`zh-CN.ts` 顶部 ❄ 冻结清单**逐字节不动**。
7. **E2E 可访问名保护清单**（❄ 逐字节不可改，新增 UI 不得抢占同名）：
   `选择图像` · `导入整个文件夹` · `图像源` · `工具流画布` · `运行整条流水线` · `关闭` · `请先选择或创建项目` · `画布为空` · `画布为空，请先添加工具块` · `结果预览` · `清空画布` · `阈值分割` · `边缘检测` · 缩略图 alt `e2e-sample.png` · `项目选择器` · `项目名称` · `新建项目` · `创建` · `删除项目 {name}` · `删除` · `矩形标注` · `删除标注 {label}` · `待运行/运行中/完成/失败/已取消`。
   新增控件建议用新值：`新建图像源`、`创建图像源`、`选择图像源`、`运行输入图像源`、`运行输入图像`、`前往图像源`——均不与上表冲突。
8. **运行输入兼容硬约束（红线）**：`UC-04` / `UC-07` / `full-workflow` 依赖"上传图 → 灯箱点选留下 `selectedId` → SPA 导航画布 → 运行"。显式选择器必须"有显式用显式、无显式回退 `selectedId`"，**严禁移除回退**。
9. **默认源语义**：每项目恰好一个 `isDefault=true` 源；可重命名、不可删除；无显式选源时上传落它；删除后如项目仍无源，由 `ensureDefaultSource` 兜底重建。

### 9. 任务依赖图

```mermaid
graph LR
  T01["T-SRC-01 契约冻结 v1.3 + DB v2 底座<br/>P0 · 串行卡点"] --> T02["T-SRC-02 持久化源实体<br/>P0 · 可并行"]
  T01 --> T03["T-SRC-03 状态层与上下文权威<br/>P0 · 可并行"]
  T01 --> T04["T-SRC-04 UI 两级导航 + 显式输入 + 双语<br/>P0 · 可并行"]
  T02 --> T05["T-SRC-05 集成联调与 E2E<br/>P0 · 串行收口"]
  T03 --> T05
  T04 --> T05
  style T01 fill:#ffe0b2,stroke:#e65100
  style T05 fill:#c8e6c9,stroke:#1b5e20
```

**并行说明**：T01 完成后，T02 / T03 / T04 由三名工程师同时开工，各自仅依赖 T01 冻结的契约签名；T05 在三者全部完成后做集成与 E2E。任何任务发现契约签名不够用，**回 T01 补版本化变更**，不得各自私改冻结文件。
