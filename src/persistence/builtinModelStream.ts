/**
 * 内置模型响应流直写（T02，架构 §3.6 / §4 时序②）。
 *
 * 与旧路径的本质区别：fetch 的 Response.Body 不经 Uint8Array[] 累积，
 * 直接交给 BinaryPorts.putModelBytes 逐块落 OPFS（或 IDB 降级 store）。
 * 只有体积/偏差校验全部通过才写 models 纯元数据（无 bytes 字段），
 * 任一步失败都清理字节、不写元数据；AbortError 原样上抛供 UI 静默处理。
 */
import { BUILTIN_PROJECT_ID } from '@domain/models/builtinModels';
import type { BuiltinModelSpec } from '@domain/models/builtinModels';
import { MAX_MODEL_SIZE_BYTES } from '@shared/constants';
import { errFileTooLarge, errInvalidParams, toAppError } from '@shared/errors';
import type { ModelId, ModelMeta } from '@shared/types';
import { nowIso } from '@shared/utils/id';
import { getDb, toPersistenceError } from './db';
import type { BinaryPorts } from './ports';
import { getBinaryPorts } from './ports';

/** 流式保存内置模型入参。 */
export interface SaveBuiltinModelStreamInput {
  /** 内置模型目录项（id / fileName / projectId 哨兵均取自它） */
  spec: BuiltinModelSpec;
  /** fetch 得到的响应体；本函数逐块消费，不整体读入堆 */
  body: ReadableStream<Uint8Array>;
  /** 预期字节数（spec.sizeBytes），用于进度与偏差校验 */
  expectedBytes: number;
  /** 允许的体积偏差比例，默认 0.1（10%） */
  toleranceRatio?: number;
  /** 进度回调，fraction ∈ [0,1]，写完元数据前封顶 0.99 */
  onProgress?: (fraction: number) => void;
  /** 取消信号；AbortError 原样上抛 */
  signal?: AbortSignal;
}

/** 是否为 AbortError（必须原样上抛，不能被 toAppError 包成 UNKNOWN）。 */
function isAbortError(error: unknown): boolean {
  return error instanceof DOMException && error.name === 'AbortError';
}

/** 取消检查。 */
function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted === true) {
    throw new DOMException('aborted', 'AbortError');
  }
}

/**
 * 清理失败写入：当前端口的字节 + 可能存在的 IDB 降级副本。
 * 清理失败只吞掉异常（失败写入本就不该留下可用记录），交启动对账兜底。
 */
async function cleanupBytes(ports: BinaryPorts, id: ModelId): Promise<void> {
  try {
    await ports.deleteModelBytes(id);
  } catch {
    // 清理失败不覆盖原始错误
  }
  try {
    const db = await getDb();
    await db.delete('modelBlobs', id);
  } catch {
    // 同上：modelBlobs 可能本就不存在
  }
}

/**
 * 流式保存内置模型：写字节 → 校验上限与偏差 → 写纯元数据 → onProgress(1)。
 * 返回写库后的 ModelMeta；sizeBytes 采用实际收到的字节数（与旧 saveBuiltinModel 一致）。
 */
export async function saveBuiltinModelStream(
  input: SaveBuiltinModelStreamInput,
): Promise<ModelMeta> {
  const {
    spec,
    body,
    expectedBytes,
    toleranceRatio = 0.1,
    onProgress,
    signal,
  } = input;
  throwIfAborted(signal);

  const ports = getBinaryPorts();
  const total = expectedBytes > 0 ? expectedBytes : 0;
  let received = 0;

  try {
    received = await ports.putModelBytes(
      spec.id,
      body,
      expectedBytes,
      (chunkReceived) => {
        received = chunkReceived;
        if (chunkReceived > MAX_MODEL_SIZE_BYTES) {
          throw errFileTooLarge(
            `模型下载 ${chunkReceived} 字节 > 上限 ${MAX_MODEL_SIZE_BYTES}`,
          );
        }
        throwIfAborted(signal);
        const fraction = total > 0 ? chunkReceived / total : 0.99;
        onProgress?.(Math.min(0.99, fraction));
      },
      signal,
    );
  } catch (error) {
    await cleanupBytes(ports, spec.id);
    if (isAbortError(error)) {
      throw error;
    }
    throw toAppError(error);
  }

  // 完成后二次校验：上限 + 与目录预期体积的偏差（防 LFS 指针页/错误内容入库）
  if (received > MAX_MODEL_SIZE_BYTES) {
    await cleanupBytes(ports, spec.id);
    throw errFileTooLarge(`模型文件 ${received} 字节 > 上限 ${MAX_MODEL_SIZE_BYTES}`);
  }
  if (received === 0) {
    await cleanupBytes(ports, spec.id);
    throw errInvalidParams('下载到的模型文件为空');
  }
  const deviation = total > 0 ? Math.abs(received - expectedBytes) / expectedBytes : 1;
  if (deviation > toleranceRatio) {
    await cleanupBytes(ports, spec.id);
    throw errInvalidParams(
      `下载文件大小异常：${received} 字节，预期约 ${expectedBytes} 字节`,
    );
  }

  const meta: ModelMeta = {
    id: spec.id,
    projectId: BUILTIN_PROJECT_ID,
    fileName: spec.fileName,
    sizeBytes: received,
    createdAt: nowIso(),
  };
  try {
    const db = await getDb();
    // v3+ models store 只存纯 ModelMeta；bytes 已在 OPFS / modelBlobs
    await db.put('models', meta);
  } catch (error) {
    await cleanupBytes(ports, spec.id);
    if (isAbortError(error)) {
      throw error;
    }
    throw toPersistenceError(error);
  }

  onProgress?.(1);
  return meta;
}
