# vision-studio 存储统一化：架构设计 + 任务分解（v2.0）

> 文档性质：交给工程师直接实现的增量架构与并行任务契约。
> 输入：`docs/STORAGE-UNIFICATION-REQUIREMENTS.md`（14 节 / FR-01~31 / NFR-01~08 / A-01~08 / D-01~10）、`docs/PRD-storage-unification.md`（需求池 + §6 Q1~Q4 主理人裁决）、现有源码逐文件核实（基线 `d52ee92`）。
> 冻结边界：`src/shared/contracts/persistence.ts`、`src/shared/types.ts`、`src/shared/errors.ts`、`src/shared/constants.ts`、`src/shared/contracts/workerProtocol.ts` 全部**零改动**；引擎 / worker 协议 / 8 个工具块 / UI 对外 API 零改动；`src/persistence/index.ts` 只做**新增导出**，既有导出逐字不动。
> 并行红线：同一文件只归一个任务（文件所有权互斥）；**任何时刻最多 3 个任务可下发**；全部跨模块接口在本章 §3 冻结，作为并行的地基。
> 任务数量说明：架构任务列表受硬上限 5 个约束，故按「5 个顶层任务 + 每任务 2~3 个可独立验收子模块」组织，等价于 11 个交付单元；文件所有权仍严格互斥，并行度上限 3 不变。

---

## Part A · 系统设计

### 1. 实现方案与选型

#### 1.1 核心难点与结论

| 难点 | 结论（下文展开） |
| --- | --- |
| 消除模型列表的结构化克隆 | `models` store 记录从 `ModelRecord = ModelMeta + bytes` 改为**纯 `ModelMeta`**；字节按 id 落到 OPFS `models/<id>.onnx`（降级 `modelBlobs`）。`listModels` / `listBuiltinModels` 只读纯元数据，天然不碰字节。`getModelBytes(id)` 签名不变，仅推理时按需读取一次（ORT 契约限制，列在范围外）。 |
| 十万级组合筛选 / 排序 / 分页 | SQLite WASM（`opfs-sahpool` VFS）在**专用 worker** 内运行 `images` 表；keyset 分页 + 覆盖索引，查询只回传当前页元数据。新增 `queryImages` 内部 API，冻结的 `listImageAssets` / `listImagesBySource` 保留**全量语义**但内部改查纯元数据。 |
| 不引入 COOP/COEP | 选 `opfs-sahpool` 而非 `opfs` VFS：前者用固定 SAH 池直接同步访问，**不需要 SharedArrayBuffer**。浏览器控制台关于 "Missing SharedArrayBuffer" 的告警来自库会顺便尝试注册 `opfs` VFS，忽略即可（已取证 SQLite 官方论坛与 `sqlite3-vfs-opfs-sahpool.c-pp.js` 源码注释）。 |
| 跨存储无原子事务 | 固定写入顺序「**先文件、后元数据**」+ 幂等 id + 启动对账；删除顺序「先文件、后 SQLite、后 IndexedDB」。所有跨存储操作经 `BinaryPorts` / `QueryPorts` 两个注册式接口，便于降级替换与单测。 |
| 多标签页冲突 | SAHPool 池文件被另一标签持有 → `installOpfsSAHPoolVfs()` 失败 → 二进制与元数据**双双切 IndexedDB 降级**，且**禁止写 OPFS/SQLite**（Q1 裁决）；IndexedDB 多标签安全，故降级写入仍开放。非阻断 toast + banner（Q2）。 |
| 迁移不阻塞 | v2→v3→v4 在**普通后台任务**中按 id 分块推进、让出主线程；`versionchange` 只建 store/index。新写入直接走新架构，迁移按 id 幂等跳过（Q3）。 |
| 对账失效策略 | 「有文件无记录」删孤儿文件；「有记录无文件」仅在 SQLite 置 `images.invalid=1` + 一次性 toast，**不自动删记录**，手动删除复用 `deleteImage(id)`（Q4）。 |
| 大文件不进首屏关键路径 | `sqlite.worker.ts` 用 `import()` 动态创建；`sqlite3.wasm` 由 `locateFile` 指向 `public/vendor/sqlite/`，只在 worker 首次 `open` 时请求。首屏模块图中**不存在** `@sqlite.org/sqlite-wasm` 静态边。 |
| 并行开发 | T01 先冻结 `BinaryPorts` / `QueryPorts` / `CapabilityStatus` / worker 协议；T02、T03、T04 只依赖 T01，可三段并行；T05 负责统一出口与集成。 |

#### 1.2 SQLite WASM 选型与加载路径

- **包**：`@sqlite.org/sqlite-wasm`（SQLite 官方 WASM 构建，非 `sql.js` / 社区移植）。
- **VFS**：`installOpfsSAHPoolVfs({ directory: '/vision-studio/sqlite' })`，数据库 `new poolUtil.OpfsSAHPoolDb('/vision-studio/sqlite/images.sqlite3')`（路径必须前置斜杠，VFS 会规范化为绝对路径）。
- **API 风格**：worker 内使用 OO1 类 API（`OpfsSAHPoolDb.exec` / `.prepare().bind().step()`），不用 `sqlite3Worker1Promiser`——promiser 自带一个 worker，无法把「构建 SQL + 分页游标 + 结果裁剪」整体放进我们自己的 worker；OO1 + 自建协议才能满足 FR-15。
- **加载链**（无任何静态边进入首屏）：
  `sqliteClient.queryImages()` → `await import('./sqlite.worker?worker')` → `new Worker()` → worker 内 `import('@sqlite.org/sqlite-wasm')` → `sqlite3InitModule({ locateFile: f => `${import.meta.env.BASE_URL}vendor/sqlite/${f}` })` → `installOpfsSAHPoolVfs()` → `CREATE TABLE/INDEX IF NOT EXISTS`。
- **能力信号**：`installOpfsSAHPoolVfs()` 因池文件被占用而失败 → 判为 `sahpool-conflict`；因 SAH API 缺失/禁用失败 → 判为 `sqlite-unavailable`。两者都不抛到 UI，而是以 `CapabilityStatus.reason` 返回。

#### 1.3 为何不需要 COOP/COEP（NFR-04）

| VFS | 机制 | SharedArrayBuffer | COOP/COEP | 结论 |
| --- | --- | --- | --- | --- |
| `opfs` | 子 worker 同步桥 | 需要 | 需要 | **不采用** |
| `opfs-sahpool` | 启动时固定数量 `FileSystemSyncAccessHandle` 池，同步 VFS 直接操作 | 不需要 | 不需要 | **采用** |

`opfs-sahpool` 无法提供库级并发（正是我们检测第二标签页的依据）；浏览器 Chrome 108+ / Safari 16.4+ 支持。GitHub Pages 无法设置 COOP/COEP，故必须用 sahpool，且必须显式调用 `installOpfsSAHPoolVfs()`（用 `?vfs=opfs` 会走错分支）。

#### 1.4 包不可用时的可执行降级（不阻塞实施）

1. `npm install @sqlite.org/sqlite-wasm` 失败或 `sqlite3.wasm` 加载失败 → `capabilities.metadata='indexeddb'`，`QueryPorts` 注册 **IndexedDB 复合索引实现**（同文件 `imageQuery.ts` 内的 `createIdbQueryPorts()`）。
2. 降级实现支持：`projectId` / `sourceId` / `createdAt` 常用筛选、单字段排序、keyset 分页（用 v4 新增复合索引 `projectId_createdAt_id`）；**不支持**任意组合筛选与 FTS（P2 本就不做）。
3. 二进制层与 SQLite 解耦：即使 SQLite 完全不可用，OPFS 仍可作为二进制主路径（`opfs-idb` 组合）。
4. 由于全部调用方只认 `QueryPorts` / `BinaryPorts`，切换后端是 `bootstrapStorage()` 中的一次注册调用，零业务代码改动。

#### 1.5 能力探测顺序（启动时 Phase 1 轻量，首次查询时 Phase 2）

```mermaid
flowchart TD
    A[启动 bootstrapStorage] --> B{isSecureContext?}
    B -- 否 --> D[IndexedDB 降级 Blob store<br/>metadata=indexeddb<br/>reason=insecure-context<br/>可读写]
    B -- 是 --> C{navigator.storage.getDirectory<br/>可写测试文件?}
    C -- 否 --> D2[IndexedDB 降级 Blob store<br/>reason=opfs-unavailable<br/>可读写·轻量提示]
    C -- 是 --> E[Phase1: binary=opfs<br/>注册 OpfsBinaryAdapter]
    E --> F{首次 SQLite 查询触发 Phase2<br/>installOpfsSAHPoolVfs}
    F -- 池被占用/锁定 --> G[binary 改 indexeddb<br/>metadata=indexeddb<br/>reason=sahpool-conflict<br/>禁写 OPFS/SQLite·toast+banner]
    F -- VFS/SAH 不可用 --> H[binary=opfs<br/>metadata=indexeddb<br/>reason=sqlite-unavailable<br/>可读写·筛选能力受限提示]
    F -- 成功 --> I[binary=opfs<br/>metadata=sqlite<br/>reason=none<br/>完整能力]
    G --> R[onCapabilityChange 通知 T05<br/>storageStatusStore 更新 banner]
    D --> R
    D2 --> R
    H --> R
    I --> R
```

> Phase 2 必须由**首次图像查询**触发（不是启动即跑），这是 NFR-03「首屏无 WASM 请求」的硬保证。第二标签冲突提示因此在该用户首次进入图像库时出现——这正是冲突产生影响的时刻。

#### 1.6 Worker 方案

- 新增**独立** `src/persistence/sqlite.worker.ts`，与既有 `src/engine/worker/pipeline.worker.ts` 完全隔离；**不改** `src/shared/contracts/workerProtocol.ts`（引擎协议冻结）。
- 新协议 `src/shared/contracts/sqliteProtocol.ts`（新增文件，不触碰冻结文件），所有错误跨线程一律序列化为 `AppError`。
- 主线程 `sqliteClient.ts` 维护 `requestId → {resolve, reject}`，worker 复用单例；`open` 失败按 `reason` 降级而**不抛错**。
- Vite `worker.format: 'es'` 已存在，直接复用；`optimizeDeps.exclude` 追加 `@sqlite.org/sqlite-wasm` 避免预打包改写 wasm 路径。

#### 1.7 Vite / GitHub Pages 资产策略

- 新增 `scripts/copy-sqlite-wasm.mjs`（仿 `copy-ort-wasm.mjs` 幂等写法）：`node_modules/@sqlite.org/sqlite-wasm/sqlite3.wasm` → `public/vendor/sqlite/sqlite3.wasm`。
- `package.json` build 脚本前置 `node scripts/copy-sqlite-wasm.mjs`；`public/vendor/*` 不入 git（沿用 `.gitignore` 现状）。
- `locateFile` 返回 `${import.meta.env.BASE_URL}vendor/sqlite/${file}`；`base='/vision-studio/'` 与 Pages 子路径一致。
- 不新增打包框架、不改 `manualChunks` 既有冻结项；SQLite glue JS 落入 worker 异步 chunk，wasm 二进制走静态资源目录。

#### 1.8 架构模式

分层 + 端口适配器（Ports & Adapters）：
`UI / 状态层 → @persistence 统一出口 → 编排层(bootstrap/deletion/migration/reconcile) → 端口接口(BinaryPorts/QueryPorts) → 适配器(OPFS / IDB / SQLite worker)`。
T01 冻结端口与注册器，其余任务面向接口编程，这是 3 人并行的制度性保障。

---

### 2. 完整文件清单

> 标记：`新增` / `修改` / `仅新增导出`；优先级 P0 必做 / P1 尽量；「所有权」列即任务号，**同文件只出现一次**。
> 「明确不动」清单见 §2.2。

#### 2.1 纳入改动的文件（全部 30 项）

| # | 路径 | 状态 | 所有权 | 优先级 | 变更摘要 |
| --- | --- | --- | --- | --- | --- |
| 1 | `package.json` | 修改 | T01 | P0 | 追加依赖 `@sqlite.org/sqlite-wasm`；build 前置 copy-sqlite-wasm |
| 2 | `vite.config.ts` | 修改 | T01 | P0 | `optimizeDeps.exclude` 追加 sqlite-wasm；`worker.format:'es'` 保持不动 |
| 3 | `scripts/copy-sqlite-wasm.mjs` | 新增 | T01 | P0 | 幂等复制 sqlite3.wasm → public/vendor/sqlite/ |
| 4 | `src/shared/contracts/storage.ts` | 新增 | T01 | P0 | `CapabilityStatus` / `ImageQuery*` / `MigrationProgress` / `ReconcileResult` / `StorageNotice` 纯类型 |
| 5 | `src/persistence/ports.ts` | 新增 | T01 | P0 | `BinaryPorts` / `QueryPorts` 接口 + `set/get` 注册器 + 通知总线 `emit/onStorageNotice` + 迁移标记常量 |
| 6 | `src/persistence/db.ts` | 修改 | T01 | P0 | `DB_VERSION 2→4`；v3/v4 upgrade 分支（只建 store/index）；纯元数据记录类型 + legacy 读类型；`toStorageError` 扩展 OPFS/SQLite 映射 |
| 7 | `src/persistence/capabilities.ts` | 新增 | T02 | P0 | Phase1 探测、Phase2 结果接入、`getCapabilities` / `assertPrimaryWritable` / `onCapabilityChange` |
| 8 | `src/persistence/opfs.ts` | 新增 | T02 | P0 | OPFS 根目录 / 目录守卫 / 分块写 / `getFile()` 无拷贝读 / `list*` / 删除；命名 `encodeURIComponent(id)` |
| 9 | `src/persistence/binaryAdapter.ts` | 新增 | T02 | P0 | `OpfsBinaryAdapter` + `IdbBinaryAdapter`（`imageBlobs`/`modelBlobs`）+ `promoteFallback*` 回迁 |
| 10 | `src/persistence/builtinModelStream.ts` | 新增 | T02 | P0 | `saveBuiltinModelStream`：响应流直写、按块进度、体积/偏差校验、失败删文件不写元数据 |
| 11 | `src/domain/models/downloadBuiltinModel.ts` | 修改 | T02 | P0 | 移除 `readBody` 的 `Uint8Array[]` 累积；缓存命中后改调流式 API；对外 `ensureBuiltinModel` 签名不变 |
| 12 | `src/persistence/sqlite.worker.ts` | 新增 | T03 | P0 | worker 入口：懒 wasm/SAHPool、DDL、参数化 SQL、keyset 查询、批量写、错误 AppError 化 |
| 13 | `src/persistence/sqliteClient.ts` | 新增 | T03 | P0 | `import()` 懒创建 worker、请求表、单例、`open` 降级信号 |
| 14 | `src/persistence/imageQuery.ts` | 新增 | T03 | P0 | `QueryPorts` 双实现（SQLite / IDB 复合索引）+ `queryImages` + 冻结读 API 委托 |
| 15 | `src/persistence/imageDb.ts` | 修改 | T03 | P0 | 写路径改「先文件后元数据」；读 API 委托 `QueryPorts`；保留校验/缩略图/并发契约 |
| 16 | `src/persistence/modelDb.ts` | 修改 | T03 | P0 | models 纯元数据；`getModelBytes` 走 `BinaryPorts`；列表零字节；`saveBuiltinModel` 保留（兼容旧调用） |
| 17 | `src/persistence/deletion.ts` | 新增 | T04 | P0 | 单图 / 源（≤200 一批）/ 项目 三方删除编排，幂等、先文件后元数据 |
| 18 | `src/persistence/migration.ts` | 新增 | T04 | P0 | v2→v3 / v3→v4 后台任务；localStorage 任务标记；`resumeMigrationIfNeeded`；进度回调 |
| 19 | `src/persistence/reconcile.ts` | 新增 | T04 | P1 | 启动对账：孤儿文件删除 / `invalid=1` 标记 + 一次性通知 |
| 20 | `src/persistence/sourceDb.ts` | 修改 | T04 | P0 | `deleteSourceCascade` 改走 `deletion.ts` 分批编排；签名不变 |
| 21 | `src/persistence/projectDb.ts` | 修改 | T04 | P0 | `deleteProject` / `refreshStats` 改走 `QueryPorts`；签名不变 |
| 22 | `src/persistence/index.ts` | 仅新增导出 | T05 | P0 | 追加新 API 导出；既有 40+ 导出逐字不动 |
| 23 | `src/persistence/bootstrap.ts` | 新增 | T05 | P0 | 一次性编排：能力探测 → 端口注册 → 后台迁移 → 后台对账 |
| 24 | `src/shared/stores/storageStatusStore.ts` | 新增 | T05 | P0 | 能力状态 / 迁移进度 / 失效计数 / 一次性提示去重 |
| 25 | `src/shared/constants/messages.ts` | 修改 | T05 | P0 | 追加 `MESSAGES.STORAGE_*` getter（additive，既有键不动） |
| 26 | `src/shared/i18n/locales/zh-CN.ts` | 修改 | T05 | P0 | 新增顶层 `storage.*`；**❄ 顶部 e2e 冻结值清单逐字节不动** |
| 27 | `src/shared/i18n/locales/en-US.ts` | 修改 | T05 | P0 | `DeepSame` 镜像新增 `storage.*` |
| 28 | `src/features/storage/StorageStatusBanner.tsx` | 新增 | T05 | P0 | 非阻断 banner + 失效图手动删除入口；新 aria-label 不占冻结名 |
| 29 | `src/app/App.tsx` | 修改 | T05 | P0 | `useEffect` 调一次 `bootstrapStorage()`；`<StorageStatusBanner />` 挂在外壳（UI 对外 API 零改动） |
| 30 | `e2e/storage-unification.spec.ts` | 新增 | T05 | P1 | 降级路径 / 跨会话缓存 / 迁移续跑 / 对账 / 第二标签冲突；复用冻结 helper |

#### 2.2 明确不动（本次不列入文件清单）

`src/shared/contracts/persistence.ts` · `src/shared/types.ts` · `src/shared/errors.ts` · `src/shared/constants.ts` · `src/shared/contracts/workerProtocol.ts` · `src/engine/**`（含 `EngineClient.ts` / `worker/pipeline.worker.ts`） · `src/domain/tools/**` · `src/features/{projects,images,pipeline,annotate}/**`（除 `App.tsx` 挂载点） · `src/persistence/annotationDb.ts` · `src/persistence/thumbnail.ts` · `src/persistence/storageInfo.ts` · `e2e/{helpers,usecases,full-workflow,source-usecases,legacy-migration,builtin-models}.spec.ts` · 偏好存储与 `settingsStore.ts`。

---

### 3. 数据结构与接口（跨模块冻结）

#### 3.1 IndexedDB v3 / v4 store 形状

`DB_VERSION: 2 → 3 → 4`；`upgrade` **只建 store/index**，不搬文件、不重写大对象。

| 版本 | Store | 键 | 索引 | 值形状 |
| --- | --- | --- | --- | --- |
| v2 现状 | projects / imageSources / annotations / images / thumbs / models | id | 见 `db.ts` | images 含 `blob`；models 含 `bytes` |
| **v3 新增** | `modelBlobs` | `id: ModelId` | 无 | `{ id, blob: Blob }`，降级专用；OPFS 可用时恒为空 |
| v3 变更 | `models` | id | projectId | **纯 `ModelMeta`，不得含 `bytes`** |
| **v4 新增** | `imageBlobs` | `id: ImageId` | 无 | `{ id, blob: Blob }`，降级专用 |
| v4 变更 | `images` | id | `projectId` / `projectId_createdAt`（既有）、`sourceId`（既有）、**新增** `projectId_createdAt_id` / `projectId_sourceId_createdAt` / `projectId_fileName` / `projectId_sizeBytes` | **纯 `ImageAssetMeta`，不得含 `blob`**；作为 SQLite 不可用时的复合索引查询源 |
| v4 不变 | thumbs | id | 无 | webp Blob（D-06 不迁 OPFS） |

```ts
// src/persistence/db.ts（T01）—— 类型层冻结；legacy 类型仅供迁移读取
export const DB_VERSION = 4;

export type ImageRecord = ImageAssetMeta;                       // v4：纯元数据
export type LegacyImageRecord = ImageAssetMeta & { blob: Blob }; // v2→v4 迁移读取用
export type ModelRecord = ModelMeta;                             // v3：纯元数据
export type LegacyModelRecord = ModelMeta & { bytes: ArrayBuffer };
export interface ImageBlobRecord { id: ImageId; blob: Blob; }
export interface ModelBlobRecord { id: ModelId; blob: Blob; }
export interface ThumbRecord { id: ImageId; blob: Blob; }

export interface VisionStudioDB extends DBSchema {
  projects:     { key: ProjectId;     value: Project;         indexes: { updatedAt: string } };
  imageSources: { key: ImageSourceId; value: ImageSource;     indexes: { projectId: ProjectId } };
  annotations:  { key: AnnotationId;  value: Annotation;      indexes: { imageId: ImageId; projectId: ProjectId } };
  images: {
    key: ImageId; value: ImageRecord;
    indexes: {
      projectId: ProjectId;
      projectId_createdAt: [ProjectId, string];
      sourceId: ImageSourceId;
      projectId_createdAt_id: [ProjectId, string, ImageId];      // v4 新增：降级 keyset
      projectId_sourceId_createdAt: [ProjectId, ImageSourceId, string]; // v4 新增
      projectId_fileName: [ProjectId, string];                    // v4 新增
      projectId_sizeBytes: [ProjectId, number];                   // v4 新增
    };
  };
  thumbs:      { key: ImageId;  value: ThumbRecord };
  models:      { key: ModelId;  value: ModelRecord;  indexes: { projectId: ProjectId } };
  imageBlobs:  { key: ImageId;  value: ImageBlobRecord };        // v4 新增
  modelBlobs:  { key: ModelId;  value: ModelBlobRecord };        // v3 新增
}
```

> **元数据单源原则**：SQLite 可用时图像元数据只在 SQLite（IndexedDB `images` 不再写入新记录，迁移完成后清空 legacy 记录）；SQLite 不可用时才用 IndexedDB `images`。任一时刻只有一个元数据源，杜绝双写漂移。项目/源/标注/缩略图/模型元数据始终只在 IndexedDB。

#### 3.2 SQLite `images` 表 DDL 与索引

```sql
CREATE TABLE IF NOT EXISTS images (
  id           TEXT PRIMARY KEY,
  projectId    TEXT NOT NULL,
  sourceId     TEXT NOT NULL,
  fileName     TEXT NOT NULL,
  relativePath TEXT,
  sizeBytes    INTEGER NOT NULL,
  width        INTEGER,
  height       INTEGER,
  mimeType     TEXT,
  createdAt    TEXT NOT NULL,          -- ISO 8601 UTC，字典序即时间序
  hash         TEXT,
  invalid      INTEGER NOT NULL DEFAULT 0   -- Q4：有记录无文件 → 1
);
CREATE INDEX IF NOT EXISTS idx_img_proj_src_created ON images(projectId, sourceId, createdAt DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_img_proj_created_id   ON images(projectId, createdAt DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_img_proj_src_name     ON images(projectId, sourceId, fileName COLLATE NOCASE, id);
CREATE INDEX IF NOT EXISTS idx_img_proj_src_size     ON images(projectId, sourceId, sizeBytes, id);
CREATE INDEX IF NOT EXISTS idx_img_proj_wh           ON images(projectId, width, height);
CREATE INDEX IF NOT EXISTS idx_img_hash              ON images(hash) WHERE hash IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_img_invalid           ON images(invalid) WHERE invalid = 1;
-- FTS5 虚表（P2）：CREATE VIRTUAL TABLE IF NOT EXISTS images_fts USING fts5(fileName, content='images');
```

**keyset 分页模板**（以 `createdAt DESC` 为例，cursor = `{value: createdAt, id}`；其它排序字段换成白名单列名与对应索引）：

```sql
SELECT id, projectId, sourceId, fileName, sizeBytes, width, height,
       mimeType, createdAt, relativePath, hash, invalid
FROM images
WHERE projectId = ?
  AND (? IS NULL OR sourceId = ?)                       -- sourceIds 单值展开为 IN (...)
  AND (? IS NULL OR createdAt >= ?)                     -- 区间筛选
  AND (? IS NULL OR createdAt <  ? OR (createdAt = ? AND id < ?))  -- keyset 游标
ORDER BY createdAt DESC, id DESC
LIMIT ?;                                                -- 默认 200，上限 500
```

> 安全：排序字段由 `ImageSortField` 白名单映射为固定列名，**不接受调用方任意字符串**；所有值走 `bind()` 参数化。多值 `sourceIds` 动态拼 `IN (?,?,…)`。结果集只含元数据，无二进制。

#### 3.3 OPFS 目录规则

| 路径 | 内容 | 命名规则 |
| --- | --- | --- |
| `/vision-studio/` | 应用私有根 | `navigator.storage.getDirectory()` 下 `getDirectoryHandle('vision-studio',{create:true})` |
| `/vision-studio/images/<key>` | 原图 | `key = encodeURIComponent(imageId)`（id 为 nanoid，通常原样；编码防止特殊字符） |
| `/vision-studio/models/<key>.onnx` | ONNX | `key = encodeURIComponent(modelId)`；内置 id `builtin:yolov8n` → `builtin%3Ayolov8n.onnx` |
| `/vision-studio/tmp/<uuid>.part` | 未完成写入 | 成功提交后删除；`finally` 无条件清理残留 |
| `/vision-studio/sqlite/` | SAHPool 池目录 | 由 VFS 管理，应用**不直接操作**其中文件 |

- 写新文件：`createWritable({ keepExistingData:false })` → 分块写 → `close()`；任一异常 `writable.abort()`，不产生半截文件。
- 覆盖写（内置模型重下）：先写 `tmp/*.part` → 成功则删旧文件 → 流式复制 part→最终路径 → 删 part（两次流式，绝不整文件入堆）。
- 读原图：`handle.getFile()` 返回 `File`（Blob 子类），**零 JS 堆拷贝**，`getImageBlob(id)` 可直接返回。
- 读模型：`getFile().arrayBuffer()` → `new Uint8Array(...)`，仅推理路径发生（ORT 契约，范围外）。

#### 3.4 降级 store 规则

| Store | 写入条件 | 读取条件 | 回迁 |
| --- | --- | --- | --- |
| `imageBlobs` | `capabilities.binary==='indexeddb'`（OPFS 不可用 / SAHPool 冲突 / 非安全上下文）且 `writableOnFallback===true` | `BinaryPorts.getImageBlob` 内部按当前后端择路，调用方无感 | `promoteFallbackImage(id)`：读 Blob → 写 OPFS → 校验 → 删降级记录；按 id 幂等 |
| `modelBlobs` | 同上 | 同上 | `promoteFallbackModel(id)` 同上 |
| 约束 | OPFS 可用时不得新增降级记录（迁移回迁后清空）；两条 store 无索引，不参与任何列表/计数查询 | | |

#### 3.5 冻结 API 如何保持（签名零改动）

| 冻结函数（声明位于 `contracts/persistence.ts`，**文件不改**） | 实现方式变化 |
| --- | --- |
| `getImageBlob(id): Promise<Blob>` | 委托 `getBinaryPorts().getImageBlob(id)`；OPFS 返回 `File`，IDB 返回降级 Blob；不存在仍抛 `IMAGE_NOT_FOUND` |
| `getModelBytes(id): Promise<Uint8Array>` | 委托 `getBinaryPorts().getModelBytes(id)`；不存在仍抛 `MODEL_NOT_FOUND`；返回新 Uint8Array 的语义不变 |
| `getThumbBlob(id): Promise<Blob|undefined>` | **完全不动**（thumbs 仍在 IDB） |
| `listImageAssets(projectId): Promise<ImageAssetMeta[]>` | 委托 `getQueryPorts().listImageMetas()`；全量语义、createdAt 降序不变；只返回纯元数据 |
| `listImagesBySource(sourceId): Promise<ImageAssetMeta[]>` | 委托 `getQueryPorts().listImageMetasBySource()`；语义不变 |
| `getImageMeta` / `countImages` / `countImagesBySource` | 同上，委托 `QueryPorts` |
| `putImage` / `importImages` / `saveModel` / `saveBuiltinModel` / `deleteImage` / `deleteModel` / `deleteSourceCascade` / `deleteProject` | **签名与返回类型不变**，内部改为端口编排（§4 时序图） |
| 引擎 / worker 协议 / 8 工具块 / UI | 零改动；仅 `App.tsx` 新增一个挂载点（非 API 变更） |

#### 3.6 新增内部 API 全量 TypeScript 签名

```ts
/* ===== src/shared/contracts/storage.ts（T01）：纯类型 ===== */
export type BinaryBackend = 'opfs' | 'indexeddb';
export type MetadataBackend = 'sqlite' | 'indexeddb';
export type DegradationReason =
  | 'none' | 'insecure-context' | 'opfs-unavailable' | 'sahpool-conflict' | 'sqlite-unavailable';

export interface CapabilityStatus {
  binary: BinaryBackend;
  metadata: MetadataBackend;
  reason: DegradationReason;
  /** OPFS/SQLite 是否可写（sahpool-conflict=false；opfs-unavailable=true） */
  writableOnPrimary: boolean;
  /** IndexedDB 降级 store 是否可写（两种降级均为 true） */
  writableOnFallback: boolean;
  noticeKey: 'storage.degraded.otherTab'
    | 'storage.degraded.limitedFilter'
    | 'storage.degraded.opfsUnavailable'
    | null;
}

export type ImageSortField = 'createdAt' | 'fileName' | 'sizeBytes' | 'width' | 'height';
export interface ImageQueryFilter {
  projectId: ProjectId;
  sourceIds?: ImageSourceId[];
  fileNameContains?: string;              // P1 前缀/包含；P2 换 FTS
  createdFrom?: string; createdTo?: string;   // ISO 8601 UTC
  sizeMin?: number; sizeMax?: number;
  widthMin?: number; widthMax?: number;
  heightMin?: number; heightMax?: number;
}
export interface ImageQueryCursor { value: string | number; id: ImageId; }
export interface ImageQueryRequest {
  filter: ImageQueryFilter;
  sortBy: ImageSortField;
  sortDir: 'asc' | 'desc';
  limit?: number;                          // 默认 200，上限 500
  cursor?: ImageQueryCursor | null;
}
export interface ImageQueryRow extends ImageAssetMeta {
  invalid: boolean;
  relativePath?: string;
  hash?: string;
}
export interface ImageQueryPage { rows: ImageQueryRow[]; nextCursor: ImageQueryCursor | null; }
export type ImageMetaRow = ImageQueryRow;

export type MigrationPhase = 'idle' | 'models' | 'images' | 'done';
export interface MigrationProgress {
  phase: MigrationPhase; done: number; total: number;
  running: boolean; lastId: ImageId | ModelId | null;
}
export interface ReconcileResult {
  scanned: number; orphanFilesDeleted: number;
  invalidRecordsMarked: number; skipped: number;
}
export interface StorageNotice {
  key: 'storage.degraded.otherTab' | 'storage.degraded.limitedFilter'
     | 'storage.degraded.opfsUnavailable' | 'storage.reconcile.invalid'
     | 'storage.migration.done';
  once: boolean;                          // true=每会话只 toast 一次
  severity: 'info' | 'warning';
  params?: Record<string, string | number>;
}
```

```ts
/* ===== src/persistence/ports.ts（T01）：接口 + 注册器 + 通知总线 ===== */
export interface BinaryPorts {
  putImageBlob(id: ImageId, data: Blob | ReadableStream<Uint8Array>, sizeBytes: number): Promise<void>;
  getImageBlob(id: ImageId): Promise<Blob>;                 // 缺失 → AppError IMAGE_NOT_FOUND
  hasImageBlob(id: ImageId): Promise<boolean>;
  deleteImageBlob(id: ImageId): Promise<void>;              // 幂等：缺失不抛
  putModelBytes(
    id: ModelId, body: ReadableStream<Uint8Array>, expectedBytes: number,
    onChunk?: (received: number) => void, signal?: AbortSignal,
  ): Promise<number>;                                       // 返回实际写入字节数
  getModelBytes(id: ModelId): Promise<Uint8Array>;
  deleteModelBytes(id: ModelId): Promise<void>;
  listFallbackImageIds(): Promise<ImageId[]>;
  listFallbackModelIds(): Promise<ModelId[]>;
  promoteFallbackImage(id: ImageId): Promise<void>;         // 回迁：按 id 幂等
  promoteFallbackModel(id: ModelId): Promise<void>;
  listOpfsImageIds(): Promise<ImageId[]>;                   // 对账用；非 OPFS 后端返回 []
  listOpfsModelIds(): Promise<ModelId[]>;
}

export interface QueryPorts {
  upsertImageMetas(rows: ImageMetaRow[]): Promise<void>;    // 批量单事务（NFR-07）
  getImageMeta(id: ImageId): Promise<ImageAssetMeta | undefined>;
  listImageMetas(projectId: ProjectId): Promise<ImageAssetMeta[]>;
  listImageMetasBySource(sourceId: ImageSourceId): Promise<ImageAssetMeta[]>;
  countImages(projectId: ProjectId): Promise<number>;
  countImagesBySource(sourceId: ImageSourceId): Promise<number>;
  queryImages(req: ImageQueryRequest): Promise<ImageQueryPage>;
  deleteImageMetas(ids: ImageId[]): Promise<void>;
  deleteImageMetasBySource(sourceId: ImageSourceId): Promise<ImageId[]>;
  deleteImageMetasByProject(projectId: ProjectId): Promise<ImageId[]>;
  listImageIdsByProject(projectId: ProjectId): Promise<ImageId[]>;
  listImageIdsBySource(sourceId: ImageSourceId): Promise<ImageId[]>;
  markInvalid(ids: ImageId[], invalid: boolean): Promise<void>;
  listInvalidImageIds(): Promise<ImageId[]>;
}

export function setBinaryPorts(p: BinaryPorts): void;
export function getBinaryPorts(): BinaryPorts;              // 未注册 → AppError STORAGE_UNAVAILABLE
export function setQueryPorts(p: QueryPorts): void;
export function getQueryPorts(): QueryPorts;
export function emitStorageNotice(n: StorageNotice): void;
export function onStorageNotice(cb: (n: StorageNotice) => void): () => void;

/** 迁移任务标记（localStorage，跨会话续跑） */
export const MIGRATION_MARKER_KEY = 'vision-studio-storage-migration';
export interface MigrationMarker {
  schema: 4; phase: MigrationPhase; lastId: string | null;
  done: number; total: number; updatedAt: string;
}
```

```ts
/* ===== T02：能力 / 二进制 / 流式写入 ===== */
// capabilities.ts
export function detectCapabilities(): Promise<CapabilityStatus>;
export function getCapabilities(): CapabilityStatus;
export function assertPrimaryWritable(): void;   // SAHPool 冲突时抛 STORAGE_UNAVAILABLE(detail='SAHPOOL_CONFLICT')
export function onCapabilityChange(cb: (s: CapabilityStatus) => void): () => void;
export function applySqliteProbe(result: { ok: boolean; reason?: 'sahpool-conflict' | 'sqlite-unavailable' }): void;

// opfs.ts（内部，供 binaryAdapter 使用）
export function getOpfsRoot(): Promise<FileSystemDirectoryHandle | null>;
export function ensureDirs(): Promise<FileSystemDirectoryHandle | null>;
export function opfsKey(id: string): string;                 // encodeURIComponent(id)
export function writeStreamToOpfs(path: string, body: ReadableStream<Uint8Array>, onChunk?: (n:number)=>void): Promise<number>;
export function readOpfsBlob(path: string): Promise<Blob>;
export function readOpfsBytes(path: string): Promise<Uint8Array>;
export function removeOpfs(path: string): Promise<void>;     // 幂等
export function listOpfsIds(dir: 'images' | 'models'): Promise<string[]>;

// binaryAdapter.ts
export function createOpfsBinaryAdapter(): BinaryPorts;
export function createIdbBinaryAdapter(): BinaryPorts;

// builtinModelStream.ts
export interface SaveBuiltinModelStreamInput {
  spec: BuiltinModelSpec;                 // 沿用 @domain/models/builtinModels 类型，不改该文件
  body: ReadableStream<Uint8Array>;
  expectedBytes: number;
  toleranceRatio?: number;                // 默认 0.1
  onProgress?: (fraction: number) => void;
  signal?: AbortSignal;
}
export function saveBuiltinModelStream(input: SaveBuiltinModelStreamInput): Promise<ModelMeta>;
// 语义：按块写 → onProgress(received/total，封顶 0.99) → 完成时校验 ≤500MB 且偏差 ≤toleranceRatio →
//       写 IDB models 纯元数据 → onProgress(1)；任一步失败：删文件/part、不写元数据、抛 AppError；AbortError 原样上抛。
```

```ts
/* ===== T03：SQLite worker / 查询 ===== */
// sqliteProtocol.ts（新增文件；既有 workerProtocol.ts 冻结不动）
export type SqlRequest =
  | { type: 'open'; requestId: string }
  | { type: 'query'; requestId: string; req: ImageQueryRequest }
  | { type: 'upsert'; requestId: string; rows: ImageMetaRow[] }
  | { type: 'deleteByIds'; requestId: string; ids: ImageId[] }
  | { type: 'deleteBySource'; requestId: string; sourceId: ImageSourceId }
  | { type: 'deleteByProject'; requestId: string; projectId: ProjectId }
  | { type: 'markInvalid'; requestId: string; ids: ImageId[]; invalid: boolean }
  | { type: 'listInvalid'; requestId: string }
  | { type: 'listAllByProject'; requestId: string; projectId: ProjectId }
  | { type: 'listAllBySource'; requestId: string; sourceId: ImageSourceId }
  | { type: 'count'; requestId: string; projectId?: ProjectId; sourceId?: ImageSourceId };
export type SqlResponse =
  | { type: 'result'; requestId: string; result: unknown }
  | { type: 'error'; requestId: string; error: AppError }
  | { type: 'unavailable'; requestId: string; reason: 'sahpool-conflict' | 'sqlite-unavailable' };

// sqliteClient.ts
export function getSqliteClient(): SqliteClient;            // 懒创建 worker；未就绪时 query 先 await open
export interface SqliteClient {
  open(): Promise<{ ok: boolean; reason?: 'sahpool-conflict' | 'sqlite-unavailable' }>;
  send<T = unknown>(req: Omit<SqlRequest, 'requestId'>): Promise<T>;
  terminate(): void;
}

// imageQuery.ts
export function createSqliteQueryPorts(): QueryPorts;
export function createIdbQueryPorts(): QueryPorts;           // 降级：复合索引 + 内存过滤/排序 + keyset
export function queryImages(req: ImageQueryRequest): Promise<ImageQueryPage>;  // 统一入口（内部 API）
```

```ts
/* ===== T04：删除 / 迁移 / 对账 ===== */
// deletion.ts
export function deleteImageCascade(id: ImageId): Promise<void>;             // 幂等，重复删不抛
export function deleteSourceImagesCascade(id: ImageSourceId): Promise<{ imageIds: ImageId[] }>; // 分批 ≤200
export function deleteProjectCascade(id: ProjectId): Promise<void>;         // 图像+模型+元数据+源+项目

// migration.ts
export interface MigrationOptions { onProgress?: (p: MigrationProgress) => void; signal?: AbortSignal; }
export function startMigration(opts?: MigrationOptions): Promise<MigrationProgress>;
export function resumeMigrationIfNeeded(opts?: MigrationOptions): Promise<void>; // 读 marker，幂等续跑
export function getMigrationProgress(): MigrationProgress;

// reconcile.ts
export function reconcileStorage(opts?: { signal?: AbortSignal }): Promise<ReconcileResult>;
```

```ts
/* ===== T05：启动编排 / 提示通道 ===== */
// bootstrap.ts
export function bootstrapStorage(): Promise<void>;           // 幂等，一次挂载只跑一次；内部不等待后台任务完成

// storageStatusStore.ts（zustand）
export interface StorageStatusStore {
  capability: CapabilityStatus | null;
  migration: MigrationProgress;
  invalidCount: number;
  notice: StorageNotice | null;
  setCapability(s: CapabilityStatus): void;
  setMigration(p: MigrationProgress): void;
  setInvalidCount(n: number): void;
  pushNotice(n: StorageNotice): void;
}
```

#### 3.7 类图（关键结构）

```mermaid
classDiagram
    class BinaryPorts {
        <<interface>>
        +putImageBlob(id, data, size) Promise~void~
        +getImageBlob(id) Promise~Blob~
        +putModelBytes(id, body, expected, onChunk, signal) Promise~number~
        +getModelBytes(id) Promise~Uint8Array~
        +promoteFallbackImage(id) Promise~void~
        +listOpfsImageIds() Promise~string[]~
    }
    class OpfsBinaryAdapter {
        -FileSystemDirectoryHandle root
        +putImageBlob(...) Promise~void~
        +writeStreamToOpfs(path, body, onChunk) Promise~number~
    }
    class IdbBinaryAdapter {
        +putImageBlob(...) Promise~void~
        +readFallback(id) Promise~Blob~
    }
    class QueryPorts {
        <<interface>>
        +upsertImageMetas(rows) Promise~void~
        +queryImages(req) Promise~ImageQueryPage~
        +markInvalid(ids, invalid) Promise~void~
        +deleteImageMetas(ids) Promise~void~
    }
    class SqliteQueryPorts {
        -SqliteClient client
        +queryImages(req) Promise~ImageQueryPage~
    }
    class IdbQueryPorts {
        +queryImages(req) Promise~ImageQueryPage~
    }
    class SqliteClient {
        -Worker worker
        -Map pending
        +open() Promise~OpenResult~
        +send(req) Promise~T~
    }
    class SqliteWorker {
        -OpfsSAHPoolDb db
        +onOpen() void
        +onQuery(req) SqlResponse
    }
    class CapabilityStatus {
        +BinaryBackend binary
        +MetadataBackend metadata
        +DegradationReason reason
        +boolean writableOnPrimary
        +boolean writableOnFallback
    }
    class MigrationService {
        +startMigration(opts) Promise~MigrationProgress~
        +resumeMigrationIfNeeded(opts) Promise~void~
        -MigrationMarker marker
    }
    class ReconcileService {
        +reconcileStorage(opts) Promise~ReconcileResult~
    }
    class StorageStatusStore {
        +CapabilityStatus capability
        +MigrationProgress migration
        +number invalidCount
        +pushNotice(n) void
    }
    BinaryPorts <|.. OpfsBinaryAdapter
    BinaryPorts <|.. IdbBinaryAdapter
    QueryPorts <|.. SqliteQueryPorts
    QueryPorts <|.. IdbQueryPorts
    SqliteQueryPorts --> SqliteClient
    SqliteClient --> SqliteWorker : postMessage
    MigrationService --> BinaryPorts
    MigrationService --> QueryPorts
    ReconcileService --> BinaryPorts
    ReconcileService --> QueryPorts
    StorageStatusStore --> CapabilityStatus
```

> 完整图另存 `docs/storage-unification-class.mermaid`（为避免覆盖 v1.3 既有 `class-diagram.mermaid`，采用带后缀的新文件）。

---

### 4. 关键流程时序图

完整 7 图另存 `docs/storage-unification-sequence.mermaid`。

#### ① 上传图片（P0）

```mermaid
sequenceDiagram
    autonumber
    participant U as useImageStore
    participant P as imageDb.putImage
    participant T as thumbnail.createThumb
    participant B as getBinaryPorts
    participant Q as getQueryPorts
    participant ID as IndexedDB thumbs
    participant CW as capabilities
    U->>CW: assertPrimaryWritable() / writableOnFallback 判定
    P->>P: assertImageSupported + measureImage
    P->>T: createThumb(file)
    T-->>P: {blob, thumbWidth, thumbHeight}
    P->>B: putImageBlob(id, file.stream(), file.size)
    alt 主路径 OPFS 写失败
        B->>B: abort() + 删除 part
        B-->>P: AppError(QUOTA_EXCEEDED / STORAGE_UNAVAILABLE)
        P-->>U: throw AppError（无元数据）
    else 写入成功（含降级 store）
        B-->>P: void
        P->>Q: upsertImageMetas([meta]) 批量单事务
        Q-->>P: void
        P->>ID: thumbs.put({id, blob}) 单事务
        ID-->>P: void
        P-->>U: ImageAssetMeta
    end
```

#### ② 内置模型流式下载（P0）

```mermaid
sequenceDiagram
    autonumber
    participant UI as 参数面板
    participant D as ensureBuiltinModel
    participant ID as IDB models(纯元数据)
    participant S as saveBuiltinModelStream
    participant B as getBinaryPorts
    UI->>D: ensureBuiltinModel(spec, signal, onProgress)
    D->>ID: getModelMeta(spec.id)
    alt 命中缓存
        ID-->>D: cached meta
        D->>UI: onProgress(1) + {meta, downloaded:false}
    else 未命中
        D->>D: fetch(builtinModelUrl(spec), {signal})
        D->>S: saveBuiltinModelStream({spec, body, expectedBytes, onProgress, signal})
        loop 每个 chunk
            S->>B: putModelBytes(id, body, expected, onChunk, signal)
            B->>B: 分块写 tmp / 目标文件；onChunk(received)
            B-->>S: received
            S->>UI: onProgress(min(0.99, received/total))
        end
        alt 体积>500MB / 偏差>10% / 取消
            S->>B: deleteModelBytes(id) 清理
            S-->>D: AppError(FILE_TOO_LARGE / INVALID_PARAMS) 或 AbortError
        else 校验通过
            S->>ID: put(models 纯元数据，id=spec.id)
            S->>UI: onProgress(1)
            S-->>D: meta
            D-->>UI: {meta, downloaded:true}
        end
    end
```

#### ③ 组合查询分页（P0）

```mermaid
sequenceDiagram
    autonumber
    participant C as 调用方(内部/后续UI)
    participant Q as imageQuery.queryImages
    participant CL as SqliteClient
    participant W as sqlite.worker
    participant ID as IDB 复合索引
    C->>Q: queryImages({filter, sortBy, sortDir, cursor, limit=200})
    Q->>Q: 读取 capabilities.metadata
    alt metadata=sqlite
        Q->>CL: send({type:'query', req})
        CL->>W: postMessage
        W->>W: 参数化 SQL + 覆盖索引 + keyset + LIMIT 200
        W-->>CL: {rows(当前页元数据), nextCursor}
        CL-->>Q: ImageQueryPage
    else metadata=indexeddb（降级）
        Q->>ID: 复合索引游标 + lowerBound(cursor) + 内存过滤/排序
        ID-->>Q: ImageQueryPage（同结构）
    end
    Q-->>C: 仅当前页元数据，无二进制
```

#### ④ 删除单图 / 源 / 项目（P0）

```mermaid
sequenceDiagram
    autonumber
    participant U as 上层(store)
    participant D as deletion.ts
    participant B as getBinaryPorts
    participant Q as getQueryPorts
    participant ID as IDB thumbs/annotations/models
    U->>D: deleteImageCascade(id) / deleteSourceImagesCascade / deleteProjectCascade
    loop 每批 ≤200 个 id
        D->>B: deleteImageBlob(id) + deleteModelBytes(id)（幂等）
        B-->>D: void
        D->>Q: deleteImageMetas(ids) 或 deleteBySource/Project
        Q-->>D: 被删 id 列表
        D->>ID: 单事务删 thumbs / annotations / models / imageSources / projects
        ID-->>D: void
    end
    Note over D: 失败重试安全：所有删除忽略"不存在"；<br/>残留交给启动对账，不抛 IMAGE_NOT_FOUND
    D-->>U: void / {imageIds}
```

#### ⑤ 迁移续跑（P0）

```mermaid
sequenceDiagram
    autonumber
    participant A as App.bootstrapStorage
    participant M as migration.ts
    participant LS as localStorage marker
    participant DB as IndexedDB v2→v4
    participant B as getBinaryPorts
    participant Q as getQueryPorts
    A->>M: resumeMigrationIfNeeded({onProgress})
    M->>LS: 读 MIGRATION_MARKER_KEY
    alt marker.phase=done 且 schema=4
        M-->>A: 跳过
    else 需续跑
        M->>DB: 打开 DB（触发 versionchange 建 store/index，不搬数据）
        loop models 每批 200，按 id > lastId
            M->>B: putModelBytes(id, blob.stream(), size)
            M->>DB: 重写 models 记录剥离 bytes（单事务）
            M->>LS: 更新 marker{phase:'models', lastId, done}
        end
        loop images 每批 200，按 id > lastId
            M->>B: putImageBlob(id, blob, size)
            M->>Q: upsertImageMetas([纯元数据])（SQLite 可用时）
            M->>DB: 剥离/删除 legacy images.blob（单事务）
            M->>LS: 更新 marker{phase:'images', lastId, done}
            M->>A: onProgress(phase, done, total) 让出主线程
        end
        M->>LS: marker.phase='done'
        M->>A: emitStorageNotice({key:'storage.migration.done', once:true})
    end
    Note over M,Q: 迁移期间新写入直接落新架构；<br/>目标 id 已存在则跳过 → 幂等
```

#### ⑥ 启动对账（P1）

```mermaid
sequenceDiagram
    autonumber
    participant A as App.bootstrapStorage
    participant R as reconcile.ts
    participant B as getBinaryPorts
    participant Q as getQueryPorts
    participant N as onStorageNotice
    A->>R: reconcileStorage()（后台，不阻断）
    R->>B: listOpfsImageIds() + listOpfsModelIds()
    R->>Q: listImageIdsByProject / listInvalidImageIds（元数据 id 集合）
    R->>R: 差集计算
    alt 有文件无记录（孤儿文件）
        R->>B: deleteImageBlob(id) / deleteModelBytes(id)
    else 有记录无文件
        R->>Q: markInvalid(ids, true)（SQLite images.invalid=1）
        R->>N: emitStorageNotice('storage.reconcile.invalid', once, {count})
    end
    R-->>A: ReconcileResult
```

#### ⑦ 第二标签页冲突（P0，Q1/Q2 裁决）

```mermaid
sequenceDiagram
    autonumber
    participant T2 as 第二标签页
    participant C as capabilities.detectCapabilities
    participant V as sqlite.worker installSAHPool
    participant S as storageStatusStore
    participant UI as StorageStatusBanner
    T2->>C: bootstrapStorage()
    C->>C: Phase1：安全上下文 + OPFS 可写 → binary=opfs
    T2->>V: 首次查询 → open → installOpfsSAHPoolVfs()
    V-->>C: unavailable{reason:'sahpool-conflict'}（池被第一标签占用）
    C->>C: binary=indexeddb, metadata=indexeddb<br/>writableOnPrimary=false, writableOnFallback=true
    C->>S: onCapabilityChange → setCapability
    S->>UI: banner 显示「另一个标签页正在使用图像库」
    S->>S: pushNotice(once) → toast（非阻断）
    T2->>T2: 后续写：assertPrimaryWritable() 抛错；<br/>降级 store 读写仍开放（IndexedDB 多标签安全）
```

---

### Part B · 任务分解

### 5. 依赖图与有序任务列表

#### 5.1 依赖图

```mermaid
graph TD
    T01["T01 底座与跨模块契约<br/>package/vite/db/ports/contracts"] --> T02["T02 能力探测+二进制适配+流式写入"]
    T01 --> T03["T03 SQLite worker+查询层"]
    T01 --> T04["T04 删除编排+迁移+对账"]
    T02 --> T05["T05 统一出口+启动编排+提示/双语+E2E"]
    T03 --> T05
    T04 --> T05
    style T01 fill:#e8f0fe,stroke:#3367d6
    style T02 fill:#e6f4ea,stroke:#2e7d32
    style T03 fill:#e6f4ea,stroke:#2e7d32
    style T04 fill:#e6f4ea,stroke:#2e7d32
    style T05 fill:#fef7e0,stroke:#f9ab00
```

**并行排班**（文件所有权互斥，上限 3）：

| 批次 | 可下发任务 | 并发数 |
| --- | --- | --- |
| 第 1 批 | T01 | 1 |
| 第 2 批 | T02、T03、T04 | 3（满额） |
| 第 3 批 | T05 | 1 |
| 集成 | typecheck / lint / build / 全部 E2E | — |

#### 5.2 任务卡片

---

**T01 · 存储底座与跨模块冻结契约**
- **文件所有权**：`package.json`、`vite.config.ts`、`scripts/copy-sqlite-wasm.mjs`、`src/shared/contracts/storage.ts`、`src/persistence/ports.ts`、`src/persistence/db.ts`（6 项，全部独占）
- **依赖**：无 · **优先级**：P0 · **可并行**：是（第 1 批，先行）
- **子模块**：① 依赖与资产脚本 ② 契约/端口冻结 ③ DB v3/v4 升级
- **验收点**：
  1. `DB_VERSION===4`；预置 v2 库打开后升级到 v4，记录数/字节/归属不变，新增 `modelBlobs`/`imageBlobs` 与 4 个复合索引齐全（可用 `scripts/smoke-persistence.mjs` 或 Playwright `addInitScript` 预置验证）。
  2. `node scripts/copy-sqlite-wasm.mjs` 产出 `public/vendor/sqlite/sqlite3.wasm` 且幂等。
  3. 契约自审：`git diff` 中 `contracts/persistence.ts` / `types.ts` / `errors.ts` / `workerProtocol.ts` **零行变更**；`ports.ts` 中所有签名与 §3.6 逐字一致。
  4. `npx tsc --noEmit` 在 T01 自身文件范围内无错（后续任务文件未落盘时允许整体报错，按文件范围核对）。

---

**T02 · 能力探测 + 二进制适配 + 内置模型流式写入**
- **文件所有权**：`src/persistence/capabilities.ts`、`opfs.ts`、`binaryAdapter.ts`、`builtinModelStream.ts`、`src/domain/models/downloadBuiltinModel.ts`（5 项）
- **依赖**：T01 · **优先级**：P0 · **可并行**：是（第 2 批）
- **子模块**：① Phase1/Phase2 能力状态机 ② OPFS/IDB 双适配器 ③ 流式下载
- **验收点**：
  1. `getBinaryPorts()` 可注册/获取；未注册调用抛 `STORAGE_UNAVAILABLE`。
  2. 禁用 OPFS（`addInitScript` 覆盖 `navigator.storage.getDirectory` 抛错）后 `putImageBlob`/`getImageBlob`/`deleteImageBlob` 经降级 store 全部可用；写 3MB 文件过程中 JS 堆无等量大数组累积（可用 `performance.memory` 或代码审查确认无 `arrayBuffer()` 全量）。
  3. `saveBuiltinModelStream` 在字节数偏差 >10% 时抛 `INVALID_PARAMS` 且 `getModelMeta(spec.id)===undefined`、OPFS 无残留 part；AbortError 原样上抛。
  4. `ensureBuiltinModel` 签名与缓存命中语义不变（`e2e/builtin-models.spec.ts` 全绿）。

---

**T03 · SQLite Worker + 不读字节的查询层**
- **文件所有权**：`src/persistence/sqlite.worker.ts`、`sqliteClient.ts`、`imageQuery.ts`、`imageDb.ts`、`modelDb.ts`（5 项）
- **依赖**：T01 · **优先级**：P0 · **可并行**：是（第 2 批；与 T02 通过 `BinaryPorts` 接口解耦）
- **子模块**：① worker + DDL/keyset ② 双 QueryPorts ③ 冻结读 API 委托
- **验收点**：
  1. 首屏网络面板**无** `sqlite3.wasm` 请求；首次 `queryImages()` 后才出现。
  2. 10 万条样本：组合筛选（项目+源+文件名+时间+体积+尺寸）、4 字段升降序、keyset 翻页，单页耗时不随总量线性增长；结果无二进制字段。
  3. `listModels`/`listBuiltinModels` 查询后 `models` 记录无 `bytes`；`getModelBytes(id)` 仍返回 `Uint8Array` 且缺模型抛 `MODEL_NOT_FOUND`。
  4. `listImageAssets` / `listImagesBySource` / `getImageBlob` / `getThumbBlob` 签名与返回类型逐字不变；`e2e/usecases.spec.ts` 与 `e2e/full-workflow.spec.ts` 全绿。
  5. `installOpfsSAHPoolVfs` 失败时 `SqliteClient.open()` 返回 `{ok:false, reason}`，不抛错、不白屏。

---

**T04 · 级联删除 + 迁移 + 对账**
- **文件所有权**：`src/persistence/deletion.ts`、`migration.ts`、`reconcile.ts`、`sourceDb.ts`、`projectDb.ts`（5 项）
- **依赖**：T01 · **优先级**：P0（migration）+ P1（reconcile） · **可并行**：是（第 2 批）
- **子模块**：① 三方删除编排 ② v2→v3→v4 后台迁移 ③ 启动对账
- **验收点**：
  1. 删单图/源/项目后 OPFS、SQLite、IndexedDB 三方一致；重复删同 id 不抛错（`e2e/source-usecases.spec.ts` 全绿）。
  2. 预置 v2 库（含 models.bytes 与 images.blob）→ 迁移后记录数/字节内容/归属一致；中途杀页面重启可续跑，无重复无丢失（`e2e/legacy-migration.spec.ts` 扩展 v3/v4 场景）。
  3. marker 位于 `localStorage['vision-studio-storage-migration']`，迁移期间 `onProgress` 每批推进且主线程可响应输入。
  4. 人为构造孤儿文件 → 被删；构造有记录无文件 → `invalid=1` + 一次 `storage.reconcile.invalid` 通知，记录仍在且可手动 `deleteImage` 清除。

---

**T05 · 统一出口 + 启动编排 + 提示/双语 + E2E**
- **文件所有权**：`src/persistence/index.ts`、`bootstrap.ts`、`src/shared/stores/storageStatusStore.ts`、`src/shared/constants/messages.ts`、`src/shared/i18n/locales/zh-CN.ts`、`en-US.ts`、`src/features/storage/StorageStatusBanner.tsx`、`src/app/App.tsx`、`e2e/storage-unification.spec.ts`（9 项）
- **依赖**：T02、T03、T04 · **优先级**：P0/P1 · **可并行**：否（第 3 批，集成任务）
- **子模块**：① barrel + bootstrap ② 提示通道 + 双语 ③ banner + E2E
- **验收点**：
  1. `@persistence` 既有导出逐字保留，新增 API 全部经此出口暴露；其他层无 `@persistence/*` 深引用（import 扫描）。
  2. 第二标签场景：banner 显示 i18n 文案，toast 只弹一次，OPFS/SQLite 写被拒而 IndexedDB 降级读写正常。
  3. `zh-CN.ts` 顶部 ❄ e2e 冻结值清单逐字节 diff 为空；`en-US.ts` 与 `DeepSame` 同构；10 条既有 E2E 冻结可访问名未被 banner 抢占。
  4. `typecheck` / `lint` / `build` / 全部 E2E 全绿（A-08）。

---

### 6. 共享知识 / 跨文件约定

| 主题 | 约定（所有任务必须遵守） |
| --- | --- |
| 单一出口 NFR-06 | 其他层只从 `@persistence` 导入；persistence 内部互引用可用 `@persistence/ports` 等深路径。T05 保证既有导出逐字不变。 |
| 端口先行 | T02/T03/T04 只依赖 T01 冻结的 `BinaryPorts` / `QueryPorts` 接口；**禁止**直连对方私有模块；集成时由 `bootstrapStorage()` 注册实现。 |
| id 命名 | 项目/图/模型/源 id 沿用 `newId()`（nanoid 12）；内置模型 id 保持 `builtin:` 前缀；OPFS 文件名一律 `encodeURIComponent(id)`；SQLite 存原始 id。 |
| createdAt | 统一 `nowIso()` 产出的 ISO 8601 UTC 字符串；写 SQLite 用 TEXT；排序/keyset 直接用字典序比较，禁止 `Date.parse` 后比较。 |
| 幂等键 | 图片/模型搬迁以 `id` 为幂等键；目标已存在（OPFS 文件或 SQLite 记录）即跳过；所有 delete 忽略"不存在"。 |
| 写入顺序 | 新写入：**文件 → 元数据 → 缩略图**；缩略图写失败非致命（列表占位），但文件+元数据失败必须回滚（删文件）。 |
| 清理顺序 | 删除：**OPFS/降级文件 → SQLite 元数据 → IndexedDB（thumbs/annotations/models/source/project）**；失败留残，交启动对账。 |
| 批量事务 NFR-07 | `upsertImageMetas` / `deleteImageMetas` / `markInvalid` 一律单事务或单条多值 SQL；禁止循环内跨事务逐条写。删除分批 ≤200。 |
| AppError 映射 | 复用既有 17 枚举，**不新增错误码**。IDB 异常 → `toPersistenceError`；OPFS/SQLite 异常 → `db.ts` 新增 `toStorageError`（`QuotaExceededError`/`NS_ERROR_DOM_QUOTA_REACHED` → `QUOTA_EXCEEDED`；SAHPool 锁/`/sqlite-unavailable` → `STORAGE_UNAVAILABLE(detail='SAHPOOL_CONFLICT'\|'SQLITE_UNAVAILABLE')`；其余 `UNKNOWN`）。worker 侧错误必须序列化为 `AppError` 再回传。 |
| 迁移标记 | `localStorage['vision-studio-storage-migration']`，结构见 §3.6 `MigrationMarker`；schema 升级不因迁移失败回滚；marker 与 SQLite 实际记录数不一致时重跑（防御 localStorage 与 IDB 被分别清理）。 |
| i18n key | 新增顶层 `storage.*`（`storage.degraded.*` / `storage.reconcile.invalid` / `storage.migration.done`）；zh-CN 与 en-US 必须同构；**不改** ❄ 冻结清单、不抢占冻结可访问名；banner aria-label 用新值「存储空间状态」。 |
| 提示通道 | 非 UI 模块一律 `emitStorageNotice()`；T05 订阅 `onStorageNotice`，`once=true` 用模块级 `Set<key>` 每会话去重，经既有 `uiStore.toast(t(key), severity)` 输出；banner 订阅 `storageStatusStore`。 |
| 测试钩子 | E2E 复用 `e2e/helpers.ts` 既有冻结 helper；新 helper 只追加不改旧；`addInitScript` 覆盖 `navigator.storage.getDirectory` 模拟 OPFS 不可用；第二标签用两 `page` 共享同一 context 验证 SAHPool 占用。 |
| 首屏红线 NFR-03 | 从 `main.tsx → App → stores → @persistence/index` 的**静态** import 链中不得出现 `@sqlite.org/sqlite-wasm` 或 `sqlite.worker`；只用 `import()` 动态创建。 |
| E2E 红线 NFR-08 | 不注入业务替身，仅拦截外部网络（HF 下载）；失败截图与追踪保留。 |

---

### 7. 待明确事项（均给出推荐默认值，不阻塞实施）

| # | 事项 | 推荐默认值（无异议即执行） | 为何不阻塞 |
| --- | --- | --- | --- |
| 1 | `ImageAssetMeta` 冻结类型无法承载 `invalid` 标记，Q4 的"标记失效"如何呈现 | SQLite `images.invalid=1` 持久化标记 + 一次性 toast + banner 内「失效图像」手动删除列表（调用既有 `deleteImage`）；冻结 API 返回值不变，新增 `queryImages` 返回 `ImageQueryRow.invalid` 供后续 UI 渐进接入 | 用新增组件实现呈现，不改任何冻结类型/API |
| 2 | 需求 §6.1 目标 store 表未列 `images`，但兼容矩阵要求「IndexedDB 复合索引模式」 | v4 保留 `images` store 为**纯元数据降级查询源**，SQLite 可用时不写入；单源原则避免双写 | 与 §9 兼容矩阵一致，已在 §3.1 定稿 |
| 3 | `@sqlite.org/sqlite-wasm` 尚未安装（当前 `node_modules` 无此包） | T01 执行 `npm install @sqlite.org/sqlite-wasm`；若 CI 环境禁用新依赖，按 §1.4 切 IDB 复合索引，功能不缺失 | 端口抽象已隔离，降级路径完整 |
| 4 | keyset 多字段排序的游标编码 | `cursor={value, id}`，`value` 为排序列当行原值（字符串或数字），排序恒带 `id` 作 tie-breaker；跨排序字段翻页时要求调用方清空 cursor | 无需额外协议字段 |
| 5 | 缩略图与元数据跨存储无法同事务 | 顺序为 文件 → SQLite 元数据 → IDB 缩略图；缩略图失败记 warning 但不回滚文件与元数据 | D-06 仍成立（缩略图仍在 IDB），失败可重新生成 |
| 6 | 迁移进度展示精度 | 每 200 条报一次 `MigrationProgress`；banner 显示阶段名 + `done/total`，不显示百分比动画 | 后台不阻断（Q3），精度足够 |
| 7 | 第二标签页"只读"边界 | 仅禁写 OPFS/SQLite（Q1 原文"禁止写只针对 OPFS/SQLite"）；IndexedDB 降级 store 可读写，避免第二标签完全不可用 | 与 PRD Q1/兼容矩阵一致 |

---

## 附：交付物索引

- 本文档：`docs/ARCHITECTURE-storage-unification.md`
- 类图副本：`docs/storage-unification-class.mermaid`
- 时序图副本：`docs/storage-unification-sequence.mermaid`
- 不覆盖 `docs/class-diagram.mermaid` / `docs/sequence-diagram.mermaid`（二者属 v1.3 源增量架构产物，保持原样）。
