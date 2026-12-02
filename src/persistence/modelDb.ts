/**
 * ONNX 模型持久化模块（models store，记录含 bytes: ArrayBuffer 二进制）：
 * 上传入库校验（.onnx 扩展名 / ≤500MB）、元数据查询、字节读取（供 ORT 会话创建）、删除。
 */
import { MAX_MODEL_SIZE_BYTES, MODEL_EXTENSION } from '@shared/constants';
import { errFileTooLarge, errModelNotFound, errUnsupportedFormat } from '@shared/errors';
import type { ModelId, ModelMeta, ProjectId } from '@shared/types';
import { newId, nowIso } from '@shared/utils/id';
import { getDb, toPersistenceError } from './db';
import type { ModelRecord } from './db';

/**
 * 校验扩展名 .onnx（大小写不敏感）与 ≤ MAX_MODEL_SIZE_BYTES（500MB）后入库，
 * 返回 ModelMeta。扩展名不符抛 UNSUPPORTED_FORMAT；超限抛 FILE_TOO_LARGE；
 * 配额不足抛 QUOTA_EXCEEDED。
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
    const bytes = await file.arrayBuffer();
    const meta: ModelMeta = {
      id: newId(),
      projectId,
      fileName: file.name,
      sizeBytes: file.size,
      createdAt: nowIso(),
    };
    const db = await getDb();
    const record: ModelRecord = { ...meta, bytes };
    await db.put('models', record);
    return meta;
  } catch (error) {
    throw toPersistenceError(error);
  }
}

/** 按 id 取模型元数据；不存在返回 undefined。 */
export async function getModelMeta(id: ModelId): Promise<ModelMeta | undefined> {
  try {
    const db = await getDb();
    const record = await db.get('models', id);
    if (record === undefined) {
      return undefined;
    }
    return {
      id: record.id,
      projectId: record.projectId,
      fileName: record.fileName,
      sizeBytes: record.sizeBytes,
      createdAt: record.createdAt,
    };
  } catch (error) {
    throw toPersistenceError(error);
  }
}

/** 项目全部模型元数据（projectId 索引查询，按 createdAt 降序）。 */
export async function listModels(projectId: ProjectId): Promise<ModelMeta[]> {
  try {
    const db = await getDb();
    const records = await db.getAllFromIndex('models', 'projectId', projectId);
    return records
      .map((record) => ({
        id: record.id,
        projectId: record.projectId,
        fileName: record.fileName,
        sizeBytes: record.sizeBytes,
        createdAt: record.createdAt,
      }))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  } catch (error) {
    throw toPersistenceError(error);
  }
}

/**
 * 供 ORT 使用：读取模型二进制为 Uint8Array（每次读取得到结构化克隆副本，
 * 调用方 transfer/detach 不影响库内记录）。不存在抛 AppError{code:'MODEL_NOT_FOUND'}。
 */
export async function getModelBytes(id: ModelId): Promise<Uint8Array> {
  try {
    const db = await getDb();
    const record = await db.get('models', id);
    if (record === undefined) {
      throw errModelNotFound(id);
    }
    return new Uint8Array(record.bytes);
  } catch (error) {
    throw toPersistenceError(error);
  }
}

/**
 * 删除模型记录与二进制。模型不存在时幂等结束（delete 为空操作），便于重复操作兜底。
 */
export async function deleteModel(id: ModelId): Promise<void> {
  try {
    const db = await getDb();
    await db.delete('models', id);
  } catch (error) {
    throw toPersistenceError(error);
  }
}
