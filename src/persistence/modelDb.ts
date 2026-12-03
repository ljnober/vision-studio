/**
 * ONNX 模型持久化模块（T03 存储统一化后：models store 只存纯 ModelMeta）。
 *
 * 冻结签名零改动：saveModel / getModelMeta / listModels / getModelBytes /
 * saveBuiltinModel / listBuiltinModels / deleteModel 的入参与返回类型全部保持。
 * 字节经 BinaryPorts 落到 OPFS / modelBlobs；getModelBytes 仍返回 Uint8Array，
 * 列表 / 元数据查询永不触碰 bytes（上传不再 arrayBuffer() 整文件入堆）。
 */
import { MAX_MODEL_SIZE_BYTES, MODEL_EXTENSION } from '@shared/constants';
import { errFileTooLarge, errUnsupportedFormat } from '@shared/errors';
import type { ModelId, ModelMeta, ProjectId } from '@shared/types';
import { newId, nowIso } from '@shared/utils/id';
import { getDb, toPersistenceError } from './db';
import type { ModelRecord } from './db';
import { getBinaryPorts } from './ports';
import { BUILTIN_PROJECT_ID } from '@domain/models/builtinModels';
import type { BuiltinModelSpec } from '@domain/models/builtinModels';

/** 把 ModelRecord（可能来自 legacy 迁移）投影为纯元数据，杜绝 bytes 外泄。 */
function toModelMeta(record: ModelRecord): ModelMeta {
  return {
    id: record.id,
    projectId: record.projectId,
    fileName: record.fileName,
    sizeBytes: record.sizeBytes,
    createdAt: record.createdAt,
  };
}

/**
 * 按 createdAt 降序读取指定项目的模型元数据（只查纯元数据，无 bytes）。
 */
async function listMetaByProject(projectId: ProjectId): Promise<ModelMeta[]> {
  const db = await getDb();
  const records = await db.getAllFromIndex('models', 'projectId', projectId);
  return records
    .map(toModelMeta)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

/**
 * 校验扩展名 .onnx（大小写不敏感）与 ≤ MAX_MODEL_SIZE_BYTES（500MB）后入库。
 * 先以 File.stream() 写二进制，再写 IDB models 纯元数据；元数据失败回滚文件。
 * 扩展名不符抛 UNSUPPORTED_FORMAT；超限抛 FILE_TOO_LARGE；配额不足抛 QUOTA_EXCEEDED。
 */
export async function saveModel(projectId: ProjectId, file: File): Promise<ModelMeta> {
  const lowerName = file.name.toLowerCase();
  if (!lowerName.endsWith(MODEL_EXTENSION)) {
    throw errUnsupportedFormat(`${file.name}：仅支持 ${MODEL_EXTENSION} 模型文件`);
  }
  if (file.size > MAX_MODEL_SIZE_BYTES) {
    throw errFileTooLarge(`${file.name}：${file.size} 字节 > 上限 ${MAX_MODEL_SIZE_BYTES}`);
  }
  try {
    const meta: ModelMeta = {
      id: newId(),
      projectId,
      fileName: file.name,
      sizeBytes: file.size,
      createdAt: nowIso(),
    };
    const binary = getBinaryPorts();
    await binary.putModelBytes(meta.id, file.stream(), file.size);
    try {
      const db = await getDb();
      const record: ModelRecord = { ...meta };
      await db.put('models', record);
    } catch (error) {
      // 元数据写失败：删除已写文件，避免留下孤儿模型
      try {
        await binary.deleteModelBytes(meta.id);
      } catch {
        // 删除幂等，忽略清理异常
      }
      throw error;
    }
    return meta;
  } catch (error) {
    throw toPersistenceError(error);
  }
}

/** 按 id 取模型元数据（不存在返回 undefined；永不返回 bytes）。 */
export async function getModelMeta(id: ModelId): Promise<ModelMeta | undefined> {
  try {
    const db = await getDb();
    const record = await db.get('models', id);
    return record === undefined ? undefined : toModelMeta(record);
  } catch (error) {
    throw toPersistenceError(error);
  }
}

/** 项目全部模型元数据（projectId 索引查询，按 createdAt 降序）。 */
export async function listModels(projectId: ProjectId): Promise<ModelMeta[]> {
  try {
    return await listMetaByProject(projectId);
  } catch (error) {
    throw toPersistenceError(error);
  }
}

/**
 * 供 ORT 使用：委托 BinaryPorts 读取模型二进制为 Uint8Array。
 * 不存在仍抛 AppError{code:'MODEL_NOT_FOUND'}（由二进制适配器保证）。
 */
export async function getModelBytes(id: ModelId): Promise<Uint8Array> {
  try {
    return await getBinaryPorts().getModelBytes(id);
  } catch (error) {
    throw toPersistenceError(error);
  }
}

/**
 * 内置模型入库（兼容旧调用）：固定 id=spec.id、projectId=哨兵（跨项目共享），
 * 把 Uint8Array 包成 ReadableStream 交 BinaryPorts，再写 IDB 纯元数据；
 * 同 id 重复下载覆盖写（幂等）。体积上限复用 MAX_MODEL_SIZE_BYTES。
 * 新主路径由 T02 的 saveBuiltinModelStream 负责流式下载与进度。
 */
export async function saveBuiltinModel(spec: BuiltinModelSpec, bytes: Uint8Array): Promise<ModelMeta> {
  if (bytes.byteLength > MAX_MODEL_SIZE_BYTES) {
    throw errFileTooLarge(`${spec.fileName}：${bytes.byteLength} 字节 > 上限 ${MAX_MODEL_SIZE_BYTES}`);
  }
  try {
    const meta: ModelMeta = {
      id: spec.id,
      projectId: BUILTIN_PROJECT_ID,
      fileName: spec.fileName,
      sizeBytes: bytes.byteLength,
      createdAt: nowIso(),
    };
    const body = new ReadableStream<Uint8Array>({
      start(controller: ReadableStreamDefaultController<Uint8Array>): void {
        controller.enqueue(bytes);
        controller.close();
      },
    });
    const binary = getBinaryPorts();
    await binary.putModelBytes(meta.id, body, meta.sizeBytes);
    try {
      const db = await getDb();
      const record: ModelRecord = { ...meta };
      await db.put('models', record);
    } catch (error) {
      try {
        await binary.deleteModelBytes(meta.id);
      } catch {
        // 删除幂等，忽略清理异常
      }
      throw error;
    }
    return meta;
  } catch (error) {
    throw toPersistenceError(error);
  }
}

/** 已下载的内置模型元数据列表（按 createdAt 降序，零字节读取）。 */
export async function listBuiltinModels(): Promise<ModelMeta[]> {
  try {
    return await listMetaByProject(BUILTIN_PROJECT_ID);
  } catch (error) {
    throw toPersistenceError(error);
  }
}

/**
 * 删除模型：先删文件（OPFS / 降级 store），再删 IDB 纯元数据。
 * 模型不存在时幂等结束（delete 为空操作），便于重复操作兜底。
 */
export async function deleteModel(id: ModelId): Promise<void> {
  try {
    await getBinaryPorts().deleteModelBytes(id);
    const db = await getDb();
    await db.delete('models', id);
  } catch (error) {
    throw toPersistenceError(error);
  }
}
