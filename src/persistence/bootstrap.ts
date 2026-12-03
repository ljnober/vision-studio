/**
 * 存储统一化启动编排（T05，架构 §3.6 / §4 / §6）。
 *
 * 职责：
 * 1. 一次性幂等启动；同步（第一个 await 之前）注册保守的 IDB 端口，
 *    避免 App 挂载时 useProjectStore.init() 抢先调用 getQueryPorts() 抛 STORAGE_UNAVAILABLE；
 * 2. 注册「自适应端口包装」——每次方法调用前按 capabilities 选后端，
 *    reason='none' 且 metadata='indexeddb'（尚未 SQLite 探测）时惰性 open() 探测，
 *    结果经 applySqliteProbe() 回写能力状态；
 * 3. 订阅 onCapabilityChange：更新 storageStatusStore + 失效端口缓存并按新状态重选；
 * 4. 订阅 onStorageNotice：once=true 每会话去重 → 经 uiStore.toast(t(key, params), severity)
 *    输出，同时 pushNotice 到 storageStatusStore；
 * 5. await detectCapabilities() 后，后台非阻塞启动迁移与对账（不 await 完成）。
 *
 * 首屏红线：本文件只经 sqliteClient 的动态 worker 使用 SQLite，
 * 无 @sqlite.org/sqlite-wasm / sqlite.worker 的静态 import 边。
 */
import type { ImageId, ImageSourceId, ModelId, ProjectId } from '@shared/types';
import type {
  CapabilityStatus,
  ImageMetaRow,
  ImageQueryRequest,
  MigrationProgress,
} from '@shared/contracts/storage';
import { t } from '@shared/i18n';
import { useUiStore } from '@shared/stores/uiStore';
import { useStorageStatusStore } from '@shared/stores/storageStatusStore';
import {
  createIdbBinaryAdapter,
  createOpfsBinaryAdapter,
} from './binaryAdapter';
import {
  applySqliteProbe,
  detectCapabilities,
  getCapabilities,
  onCapabilityChange,
} from './capabilities';
import {
  createIdbQueryPorts,
  createSqliteQueryPorts,
} from './imageQuery';
import { resumeMigrationIfNeeded } from './migration';
import {
  getQueryPorts,
  onStorageNotice,
  setBinaryPorts,
  setQueryPorts,
} from './ports';
import type { BinaryPorts, QueryPorts } from './ports';
import { reconcileStorage } from './reconcile';
import { getSqliteClient } from './sqliteClient';

/** 幂等启动 Promise：同一会话多次调用共享同一次编排。 */
let bootstrapPromise: Promise<void> | null = null;

/** 二进制后端缓存；capabilities 变化时失效。 */
let cachedBinaryBackend: 'opfs' | 'indexeddb' | null = null;
let cachedBinaryPorts: BinaryPorts | null = null;

/** 元数据后端缓存；capabilities 变化时失效。 */
let cachedQueryBackend: 'sqlite' | 'indexeddb' | null = null;
let cachedQueryPorts: QueryPorts | null = null;

/** 进行中的 SQLite 惰性探测（并发调用共享同一次 open）。 */
let sqliteProbe: Promise<QueryPorts> | null = null;

/** once=true 提示的每会话去重集合（模块级，跨 bootstrap 幂等调用共享）。 */
const seenNoticeKeys = new Set<string>();

/** 按二进制后端取（缓存的）适配器。 */
function binaryPortsFor(backend: 'opfs' | 'indexeddb'): BinaryPorts {
  if (cachedBinaryBackend !== backend || cachedBinaryPorts === null) {
    cachedBinaryPorts = backend === 'opfs'
      ? createOpfsBinaryAdapter()
      : createIdbBinaryAdapter();
    cachedBinaryBackend = backend;
  }
  return cachedBinaryPorts;
}

/** 按元数据后端取（缓存的）查询端口。 */
function queryPortsFor(backend: 'sqlite' | 'indexeddb'): QueryPorts {
  if (cachedQueryBackend !== backend || cachedQueryPorts === null) {
    cachedQueryPorts = backend === 'sqlite'
      ? createSqliteQueryPorts()
      : createIdbQueryPorts();
    cachedQueryBackend = backend;
  }
  return cachedQueryPorts;
}

/** 能力变化时失效两个缓存；下一次调用按新状态重选。 */
function invalidatePortCaches(): void {
  cachedBinaryBackend = null;
  cachedBinaryPorts = null;
  cachedQueryBackend = null;
  cachedQueryPorts = null;
}

/**
 * 按当前能力选择二进制端口。
 * binary==='opfs' → OPFS 适配器；否则（含 SAHPool 冲突 / OPFS 不可用 / 未探测）→ IDB 降级适配器。
 */
function resolveBinaryPorts(): BinaryPorts {
  const status: CapabilityStatus = getCapabilities();
  return binaryPortsFor(status.binary === 'opfs' ? 'opfs' : 'indexeddb');
}

/**
 * 按当前能力选择元数据端口。
 *
 * - metadata==='sqlite' → SQLite 端口；
 * - reason!=='none'（明确降级）→ IDB 端口；
 * - reason==='none' 且 metadata==='indexeddb'（T02 初始「尚未探测」态）
 *   → 惰性 await getSqliteClient().open()，回写 applySqliteProbe 后按新状态选端口。
 *
 * 这是「迁移写入 SQLite 后不会被静态 IDB 端口读空」的关键：
 * 每次方法调用都重新解析，能力一变即走新后端。
 */
async function resolveQueryPorts(): Promise<QueryPorts> {
  const status = getCapabilities();
  if (status.metadata === 'sqlite') {
    return queryPortsFor('sqlite');
  }
  if (status.reason !== 'none') {
    return queryPortsFor('indexeddb');
  }
  if (sqliteProbe === null) {
    const probe = (async (): Promise<QueryPorts> => {
      try {
        const result = await getSqliteClient().open();
        // applySqliteProbe 触发 onCapabilityChange → invalidatePortCaches。
        applySqliteProbe({ ok: result.ok, reason: result.reason });
        const after = getCapabilities();
        return queryPortsFor(after.metadata === 'sqlite' ? 'sqlite' : 'indexeddb');
      } finally {
        sqliteProbe = null;
      }
    })();
    sqliteProbe = probe;
  }
  return sqliteProbe;
}

/**
 * 自适应 BinaryPorts 包装：每个方法调用前重新按能力选适配器。
 * 同步注册时 capabilities 仍为初始态（binary='indexeddb'），故天然是保守 IDB 后端。
 */
function createAdaptiveBinaryPorts(): BinaryPorts {
  return {
    async putImageBlob(
      id: ImageId,
      data: Blob | ReadableStream<Uint8Array>,
      sizeBytes: number,
    ): Promise<void> {
      await resolveBinaryPorts().putImageBlob(id, data, sizeBytes);
    },
    async getImageBlob(id: ImageId): Promise<Blob> {
      return await resolveBinaryPorts().getImageBlob(id);
    },
    async hasImageBlob(id: ImageId): Promise<boolean> {
      return await resolveBinaryPorts().hasImageBlob(id);
    },
    async deleteImageBlob(id: ImageId): Promise<void> {
      await resolveBinaryPorts().deleteImageBlob(id);
    },
    async putModelBytes(
      id: ModelId,
      body: ReadableStream<Uint8Array>,
      expectedBytes: number,
      onChunk?: (received: number) => void,
      signal?: AbortSignal,
    ): Promise<number> {
      return await resolveBinaryPorts().putModelBytes(id, body, expectedBytes, onChunk, signal);
    },
    async getModelBytes(id: ModelId): Promise<Uint8Array> {
      return await resolveBinaryPorts().getModelBytes(id);
    },
    async deleteModelBytes(id: ModelId): Promise<void> {
      await resolveBinaryPorts().deleteModelBytes(id);
    },
    async listFallbackImageIds(): Promise<ImageId[]> {
      return await resolveBinaryPorts().listFallbackImageIds();
    },
    async listFallbackModelIds(): Promise<ModelId[]> {
      return await resolveBinaryPorts().listFallbackModelIds();
    },
    async promoteFallbackImage(id: ImageId): Promise<void> {
      await resolveBinaryPorts().promoteFallbackImage(id);
    },
    async promoteFallbackModel(id: ModelId): Promise<void> {
      await resolveBinaryPorts().promoteFallbackModel(id);
    },
    async listOpfsImageIds(): Promise<ImageId[]> {
      return await resolveBinaryPorts().listOpfsImageIds();
    },
    async listOpfsModelIds(): Promise<ModelId[]> {
      return await resolveBinaryPorts().listOpfsModelIds();
    },
  };
}

/**
 * 自适应 QueryPorts 包装：每个方法调用前 await resolveQueryPorts() 选后端。
 * 与 BinaryPorts 包装一起构成「端口注册一次、后端随时可切」的集成层。
 */
function createAdaptiveQueryPorts(): QueryPorts {
  return {
    async upsertImageMetas(rows: ImageMetaRow[]): Promise<void> {
      await (await resolveQueryPorts()).upsertImageMetas(rows);
    },
    async getImageMeta(id: ImageId) {
      return await (await resolveQueryPorts()).getImageMeta(id);
    },
    async listImageMetas(projectId: ProjectId) {
      return await (await resolveQueryPorts()).listImageMetas(projectId);
    },
    async listImageMetasBySource(sourceId: ImageSourceId) {
      return await (await resolveQueryPorts()).listImageMetasBySource(sourceId);
    },
    async countImages(projectId: ProjectId): Promise<number> {
      return await (await resolveQueryPorts()).countImages(projectId);
    },
    async countImagesBySource(sourceId: ImageSourceId): Promise<number> {
      return await (await resolveQueryPorts()).countImagesBySource(sourceId);
    },
    async queryImages(req: ImageQueryRequest) {
      return await (await resolveQueryPorts()).queryImages(req);
    },
    async deleteImageMetas(ids: ImageId[]): Promise<void> {
      await (await resolveQueryPorts()).deleteImageMetas(ids);
    },
    async deleteImageMetasBySource(sourceId: ImageSourceId): Promise<ImageId[]> {
      return await (await resolveQueryPorts()).deleteImageMetasBySource(sourceId);
    },
    async deleteImageMetasByProject(projectId: ProjectId): Promise<ImageId[]> {
      return await (await resolveQueryPorts()).deleteImageMetasByProject(projectId);
    },
    async listImageIdsByProject(projectId: ProjectId): Promise<ImageId[]> {
      return await (await resolveQueryPorts()).listImageIdsByProject(projectId);
    },
    async listImageIdsBySource(sourceId: ImageSourceId): Promise<ImageId[]> {
      return await (await resolveQueryPorts()).listImageIdsBySource(sourceId);
    },
    async markInvalid(ids: ImageId[], invalid: boolean): Promise<void> {
      await (await resolveQueryPorts()).markInvalid(ids, invalid);
    },
    async listInvalidImageIds(): Promise<ImageId[]> {
      return await (await resolveQueryPorts()).listInvalidImageIds();
    },
  };
}

/** 启动编排主体（由 bootstrapStorage 以模块级 Promise 包裹保证幂等）。 */
async function runBootstrap(): Promise<void> {
  // ── 关键：以下两行必须在第一个 await 之前同步执行 ──
  // App 的 useProjectStore.init() effect 可能在 detectCapabilities 完成前
  // 就调用 refreshStats → getQueryPorts()；自适应包装在初始能力态下解析为 IDB，
  // 因此同步注册它既能消除竞态，又不会把后端永久钉死在 IDB。
  setBinaryPorts(createAdaptiveBinaryPorts());
  setQueryPorts(createAdaptiveQueryPorts());

  // 能力变化：失效端口缓存 → 下一次调用按新状态重选；同步更新 banner 状态。
  onCapabilityChange((status) => {
    invalidatePortCaches();
    useStorageStatusStore.getState().setCapability(status);
  });

  // 提示通道：once=true 每会话只 toast 一次；先入 banner 状态，再输出 toast。
  onStorageNotice((notice) => {
    useStorageStatusStore.getState().pushNotice(notice);
    if (notice.once && seenNoticeKeys.has(notice.key)) {
      return;
    }
    if (notice.once) {
      seenNoticeKeys.add(notice.key);
    }
    try {
      useUiStore.getState().toast(t(notice.key, notice.params), notice.severity);
    } catch {
      // 提示为旁路：文案解析异常不得影响存储主流程
    }
  });

  // Phase 1 探测（OPFS 可写性）；Phase 2 由首次查询经 resolveQueryPorts 惰性触发。
  await detectCapabilities();
  useStorageStatusStore.getState().setCapability(getCapabilities());

  // 后台任务：迁移与对账都不在 bootstrap 内 await，不阻塞首屏。
  void (async () => {
    await resumeMigrationIfNeeded({
      onProgress: (p: MigrationProgress) => {
        useStorageStatusStore.getState().setMigration(p);
      },
    });
    const result = await reconcileStorage();
    useStorageStatusStore.getState().setInvalidCount(result.invalidRecordsMarked);
  })().catch(() => {
    // 后台失败不阻断启动；迁移 marker 保留供下次续跑，对账残留下次再扫
  });
}

/**
 * 一次性启动存储统一化（App 挂载调用；自身幂等）。
 * 同步注册端口在 runBootstrap 的第一个真正 await 之前完成。
 */
export function bootstrapStorage(): Promise<void> {
  if (bootstrapPromise === null) {
    bootstrapPromise = runBootstrap();
  }
  return bootstrapPromise;
}

/** 便捷函数：经当前自适应 QueryPorts 列出被对账标记为失效的图像 id。 */
export async function listInvalidImageIds(): Promise<ImageId[]> {
  return await getQueryPorts().listInvalidImageIds();
}
