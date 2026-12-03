# vision-studio 存储统一化需求

- 状态：待实施（由其他会话执行）
- 基线提交：`d52ee92`
- 适用范围：纯前端视觉平台，无后端，GitHub Pages 托管
- 本文只描述需求、数据归属、约束与验收标准，不包含实现代码

## 1. 目标

1. 解决当前最严重的性能问题：`listModels` / `listBuiltinModels` 通过 `getAllFromIndex` 把模型 `ArrayBuffer` 全量结构化克隆进 JS 堆。
2. 建立清晰的三层存储职责：偏好、结构化元数据、大文件二进制各归其位。
3. 支撑十万级图像元数据的筛选、排序与分页查询。
4. 保持引擎与 UI 侧对外 API 不变，使持久化层改造局部化。
5. 兼容 OPFS 不可用环境，提供自动降级路径。

## 2. 现状盘点

| 存储位置 | 当前存放内容 | 问题 |
|---|---|---|
| IndexedDB `vision-studio` v2（6 个 store） | projects、imageSources、annotations 为 JSON；images 含原图 Blob；thumbs 为 webp Blob；models 含 `ArrayBuffer` | 模型列表读取时把全部字节克隆进堆；图像列表读取时带 Blob 引用 |
| 浏览器键值存储 | 偏好 v2、上次项目 id | 无问题，保持不变 |
| Zustand 内存 store | 项目、图像元数据、画布图、标注、UI 状态 | 二进制未进入 React 状态，保持不变 |
| 引擎会话内存 | worker 与主线程各持 LRU(2) 的 `Uint8Array` + ORT session | 同一模型可能双份字节，列为后续优化 |
| objectURL / 临时引用 | 缩略图、原图、灯箱、OpenCV 脚本、picker `File[]` | 保持现有释放逻辑 |
| HTTP 缓存 | OpenCV.js、ORT wasm | 浏览器托管，保持不变 |
| OPFS / SQLite / 后端 | 未使用 | 本需求引入 OPFS 与 SQLite，仍不引入后端 |

## 3. 已确定的设计决策

| 编号 | 决策 | 理由 |
|---|---|---|
| D-01 | 二进制主存储改为 OPFS | 大文件流式读写，不产生结构化克隆开销 |
| D-02 | IndexedDB 只存元数据与小缩略图 | 索引与事务适合结构化数据；列表查询不再触碰二进制 |
| D-03 | 图像元数据主查询迁至 SQLite（OPFS 内） | 十万级任意组合筛选、排序、分页需要 SQL 查询能力 |
| D-04 | SQLite 使用 `opfs-sahpool` VFS | 不需要 SharedArrayBuffer、不需要 COOP/COEP，适配 GitHub Pages |
| D-05 | IndexedDB 保留 `imageBlobs` / `modelBlobs` 作为降级 store | OPFS 不可用或第二标签页冲突时仍可运行 |
| D-06 | 缩略图继续留在 IndexedDB | 体积小，且与图像元数据同事务写入更简洁 |
| D-07 | 删除顺序为“先删文件，再删元数据” | 避免“有记录无文件”的坏状态；残留由启动对账清理 |
| D-08 | 对外 API 签名全部冻结 | 引擎、worker、UI 与工具块零改动 |
| D-09 | 不引入后端、不改用 OPFS 存缩略图 | 当前需求可由浏览器本地存储覆盖 |
| D-10 | 整包导入导出、FTS 全文搜索列为后续阶段 | 先完成主链路，避免一次性改动过大 |

## 4. 分层架构总览

| 层 | 存储内容 | 关键约束 |
|---|---|---|
| localStorage | 偏好 v2（语言、主题、WebGPU 偏好、上次标签）、独立上次项目键 | 只存小而同步的数据，不存二进制 |
| IndexedDB | projects、imageSources、annotations、model 元数据、thumbs、降级 Blob store | 批量写合并进单事务；项目写前先读改写整对象 |
| SQLite（OPFS 内） | images 表及索引，可选 FTS 虚表 | 作为图像元数据主查询源；在 worker 中运行 |
| OPFS 文件 | 原图、ONNX 模型、SQLite 数据库文件 | 按稳定 id 命名；不持久化文件句柄 |
| 内存 | Zustand store、引擎 LRU、运行时单例、objectURL | 不持久化；保留现有释放与取消逻辑 |
| HTTP 缓存 | vendor 静态资源 | 浏览器托管，不纳入改造 |

## 5. 数据归属总表

| 数据类型 | 当前位置 | 目标位置 | 对外接口影响 |
|---|---|---|---|
| 项目 / 图像源 / 标注 | IndexedDB | IndexedDB | 无 |
| 图像元数据 | IndexedDB images（含 blob） | SQLite images 表 | 现有列表 API 保留，新增查询 API |
| 原图二进制 | IndexedDB images.blob | OPFS `images/<id>` | `getImageBlob(id)` 不变 |
| 缩略图 | IndexedDB thumbs | IndexedDB thumbs | 无 |
| 模型元数据 | IndexedDB models（含 bytes） | IndexedDB models（纯元数据） | 无 |
| ONNX 二进制 | IndexedDB models.bytes | OPFS `models/<id>.onnx` | `getModelBytes(id)` 不变 |
| 偏好 | 浏览器键值存储 | 不变 | 无 |
| 降级二进制 | 无 | IndexedDB `imageBlobs` / `modelBlobs` | 由适配层屏蔽 |

## 6. 数据结构需求

### 6.1 IndexedDB

| Store | 键 | 索引 | 值的要求 |
|---|---|---|---|
| projects | id | updatedAt | 项目元数据 + graph + labels + stats，保持现状 |
| imageSources | id | projectId | 源元数据，保持现状 |
| annotations | id | imageId、projectId | 标注 JSON，保持现状 |
| models | id | projectId | 仅 ModelMeta 字段，**不得包含 bytes** |
| thumbs | id | 无 | 缩略图 webp Blob，保持现状 |
| imageBlobs（新增） | id | 无 | 降级用原图 Blob，OPFS 可用时应为空 |
| modelBlobs（新增） | id | 无 | 降级用 ONNX Blob，OPFS 可用时应为空 |

数据库版本需从 v2 递增：v3 对应模型拆分，v4 对应图像拆分。`versionchange` 事务只负责建 store 与索引，不执行大文件搬迁。

### 6.2 SQLite images 表

| 字段 | 类型语义 | 说明 |
|---|---|---|
| id | 文本主键 | 与 OPFS 文件名、缩略图 id 对应 |
| projectId | 文本，非空 | 项目归属 |
| sourceId | 文本，非空 | 图像源归属 |
| fileName | 文本，非空 | 原始文件名 |
| relativePath | 文本，可空 | 整目录导入时保留的相对路径 |
| sizeBytes | 整数，非空 | 文件体积 |
| width / height | 整数 | 像素尺寸 |
| mimeType | 文本 | 归一化 MIME |
| createdAt | 文本，非空 | ISO 时间字符串，升序即创建顺序 |
| hash | 文本，可空 | 可选，用于重复图去重 |

| 索引 | 字段组合 | 支撑的查询 |
|---|---|---|
| 主时间索引 | projectId、sourceId、createdAt 降序 | 按项目/源列图并按时间排序 |
| 文件名索引 | projectId、sourceId、fileName（大小写不敏感） | 文件名排序与前缀筛选 |
| 体积索引 | projectId、sourceId、sizeBytes | 体积区间筛选 |
| 尺寸索引 | projectId、width、height | 分辨率筛选 |
| 哈希索引 | hash | 去重查询 |
| 全文虚表（可选，P2） | fileName | 文件名全文搜索 |

### 6.3 OPFS 目录

| 路径 | 内容 | 命名规则 |
|---|---|---|
| 根目录 `vision-studio/` | 应用私有目录 | 与其他应用隔离 |
| `images/` | 原图文件 | `<imageId>`，不含扩展名亦可，按 id 查找 |
| `models/` | ONNX 文件 | `<modelId>.onnx` |
| `tmp/` | 未完成写入的中间文件 | 写入成功后移到最终位置，失败则清理 |
| SQLite VFS 池目录 | SQLite 数据库文件 | 由 VFS 管理，应用不直接操作文件 |

## 7. 功能需求

### 7.1 适配与降级

| 编号 | 需求 |
|---|---|
| FR-01 | 提供统一二进制适配层，屏蔽 OPFS 与 IndexedDB 降级 store 的差异。 |
| FR-02 | 启动时探测 OPFS 能力（安全上下文、目录句柄、可写流）。探测失败则自动切换到 IndexedDB 降级 store。 |
| FR-03 | `getImageBlob(id)`、`getModelBytes(id)`、`getThumbBlob(id)` 等对外签名与返回类型保持不变。 |
| FR-04 | 所有列表、计数、元数据查询均不得读取原图或 ONNX 字节。 |
| FR-05 | OPFS 恢复可用后，迁移任务把降级 store 中的 Blob 搬到 OPFS 并删除降级记录，按 id 幂等。 |

### 7.2 写入路径

| 编号 | 需求 |
|---|---|
| FR-06 | 上传图片：picker File → OPFS 流式写入 `images/<id>` → 成功后再写缩略图与元数据。 |
| FR-07 | 内置模型下载：响应流直接写入 OPFS 文件，按块上报进度；体积校验失败时删除文件且不写元数据。 |
| FR-08 | 上传/下载过程不得把完整文件累积为内存中的 `Uint8Array` 后再写入。 |
| FR-09 | 单图入库仍保留格式白名单与体积上限校验；模型保留扩展名与 500MB 上限校验。 |
| FR-10 | 写入失败时必须清理已创建的中间文件，不留半截文件。 |

### 7.3 查询、筛选与排序

| 编号 | 需求 |
|---|---|
| FR-11 | 保留现有 `listImageAssets` / `listImagesBySource` 契约，内部改为查询 SQLite 元数据。 |
| FR-12 | 新增通用图像查询能力：按项目、图像源、文件名、创建时间区间、体积区间、分辨率区间组合筛选。 |
| FR-13 | 支持按创建时间、文件名、体积、分辨率排序，支持升序与降序。 |
| FR-14 | 分页采用 keyset 方式，默认每页 200 条；不得随数据总量线性扫描。 |
| FR-15 | 查询在 worker 中执行，结果只返回当前页元数据，不返回二进制。 |
| FR-16 | 文件名全文搜索作为 P2 可选项，不阻塞 P0/P1 实施。 |

### 7.4 删除与级联

| 编号 | 需求 |
|---|---|
| FR-17 | 删除单张图像：先删 OPFS 文件，再删 SQLite 元数据、IndexedDB 缩略图与标注。 |
| FR-18 | 删除图像源：分批删除源下图像（每批不超过 200），逐批清理文件、元数据、缩略图与标注。 |
| FR-19 | 删除项目：级联清理该项目全部图像文件、模型文件、SQLite 元数据、IndexedDB 记录与图像源。 |
| FR-20 | 删除操作失败后重试应安全；重复删除同一 id 不得抛错。 |

### 7.5 迁移与对账

| 编号 | 需求 |
|---|---|
| FR-21 | v2 → v3 迁移：把 `models.bytes` 搬到 OPFS（或降级 store），元数据剥离 bytes 后写回。 |
| FR-22 | v3 → v4 迁移：把 `images.blob` 搬到 OPFS（或降级 store），元数据写入 SQLite。 |
| FR-23 | 数据搬迁必须在普通事务/任务中完成，不得在 `versionchange` 回调内等待文件 IO。 |
| FR-24 | 迁移任务按 id 幂等，中断后重启可继续；已有目标记录时跳过。 |
| FR-25 | 启动时对账：比对 SQLite 图像记录、IndexedDB 缩略图与 OPFS 文件。 |
| FR-26 | 对账发现“有文件无记录”时删除孤儿文件；“有记录无文件”时标记失效并提示用户。 |
| FR-27 | 内置模型缓存通过 id 判定命中，跨会话仍显示“已下载”且可直接推理。 |

### 7.6 多标签页与配额

| 编号 | 需求 |
|---|---|
| FR-28 | `opfs-sahpool` 不支持多标签页并发时，第二标签页自动降级到 IndexedDB 复合索引模式。 |
| FR-29 | 降级模式下应在界面提示“另一个标签页正在使用图像库”，并禁止写操作或提供明确引导。 |
| FR-30 | 继续使用 `navigator.storage.estimate()` 展示总体用量；P2 阶段再按项目/类型细分。 |
| FR-31 | 配额异常继续归一化为既有 AppError 错误码，UI 提示链路不变。 |

## 8. 非功能需求

| 编号 | 需求 |
|---|---|
| NFR-01 | 十万级元数据下，筛选/排序/分页查询耗时不应随总量线性增长。 |
| NFR-02 | 模型列表与内置模型列表查询完成后，JS 堆中不应新增与模型文件体积相当的字节副本。 |
| NFR-03 | SQLite WASM 与 VFS 资源按需懒加载，不进入首屏关键路径。 |
| NFR-04 | 不依赖 COOP/COEP 响应头，保持 GitHub Pages 可部署。 |
| NFR-05 | 兼容 HTTPS 与安全上下文下的主流浏览器；不支持环境走降级路径。 |
| NFR-06 | 保留持久化层单一出口红线：其他层只从统一入口导入 API。 |
| NFR-07 | 批量写合并进单事务；禁止循环内跨事务逐条写入。 |
| NFR-08 | 继续执行现有红线：不注入业务替身的 E2E、失败截图与追踪保留。 |

## 9. 兼容与降级矩阵

| 环境 | 二进制主路径 | 图像元数据路径 | 说明 |
|---|---|---|---|
| HTTPS + OPFS + SAHPool 可用 | OPFS | SQLite（OPFS） | 完整能力 |
| OPFS 可用但 SQLite VFS 不可用 | OPFS | IndexedDB 复合索引 + 分页 | 无任意组合查询与全文搜索 |
| OPFS 不可用 | IndexedDB 降级 Blob store | SQLite 若可用，否则 IndexedDB | 功能可用，性能下降 |
| 第二标签页占用 SAHPool | IndexedDB 降级 Blob store | IndexedDB 复合索引模式 | 提示用户，避免并发写坏库 |

## 10. 迁移与版本规划

| 版本 | Schema 变更 | 数据迁移任务 |
|---|---|---|
| v2（现状） | 6 个 store，models 含 bytes，images 含 blob | 无 |
| v3 | models 去 bytes；新增 modelBlobs 降级 store | 模型字节搬 OPFS 或降级 store；元数据写回 |
| v4 | images 去 blob；新增 imageBlobs 降级 store | 图像元数据批量写入 SQLite；原图搬 OPFS 或降级 store |

要求：schema 升级先于数据迁移；数据迁移失败不得回滚 schema，应保留任务标记并在下次启动重试。

## 11. 验收标准

| 编号 | 验收项 | 判定方式 |
|---|---|---|
| A-01 | 模型列表查询不再读取字节 | 升级后检查 models 记录无 bytes 字段；列表查询后无大内存增长 |
| A-02 | 跨会话模型缓存可用 | 刷新后内置模型仍显示已下载，并可完成一次推理 |
| A-03 | 迁移不丢数据 | v2 数据库升级后记录数、字节内容、归属关系一致 |
| A-04 | 十万级筛选排序 | 以十万级元数据样本验证组合筛选、多字段排序与分页 |
| A-05 | 降级路径可用 | 禁用 OPFS 后上传、读取、删除仍正常 |
| A-06 | 多标签页行为 | 第二标签页进入降级模式并提示，不写坏数据库 |
| A-07 | 级联删除无残留 | 删源/删项目后 OPFS、SQLite、IndexedDB 三方记录一致 |
| A-08 | 回归通过 | 现有 typecheck、lint、build、E2E 全部通过，新增用例通过 |

## 12. 风险与约束

| 风险 | 应对 |
|---|---|
| SQLite WASM 增加产物体积 | 懒加载，仅图像查询页面触发 |
| SAHPool 无多标签页并发 | 能力检测 + 自动降级 + 用户提示 |
| 跨存储无原子事务 | 固定写入顺序 + 启动对账 + 幂等重试 |
| OPFS 受配额限制 | 复用现有配额提示；超限时映射 QUOTA_EXCEEDED |
| 大文件仍需在推理时进入堆 | 属 ORT 契约限制；仅推理时发生，列表与缓存命中不触发 |
| 图像元数据双写 SQLite 与 IndexedDB | 明确 SQLite 为主查询源，IndexedDB 只保留缩略图与降级 store |

## 13. 不包含范围

- 不引入后端服务或远程数据库。
- 不把缩略图迁移到 OPFS。
- 不在本阶段实现 FTS5 全文搜索、整包导入导出、LRU 内存优化。
- 不改动引擎、worker 协议、工具块与 UI 的对外 API。
- 不修改偏好存储方式。

## 14. 待确认假设

以下为当前默认假设，实施前如与实际需求冲突应优先确认：

| 假设 | 默认值 |
|---|---|
| 筛选字段 | 项目、图像源、文件名、创建时间、体积、分辨率 |
| 排序字段 | 创建时间、文件名、体积、分辨率 |
| 全文搜索 | P2 再做，P1 只做前缀/包含匹配 |
| 多标签页策略 | 第二标签页自动降级并提示 |
| SQLite 体积与 worker 复杂度 | 已接受 |
| 需求文档落盘位置 | 本文件 |
