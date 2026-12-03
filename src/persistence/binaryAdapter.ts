/**
 * BinaryPorts 双适配器（T02，架构 §3.4 / §3.6）。
 *
 * - OPFS 适配器：主路径，零拷贝读图、流式写文件、按 id 幂等回迁降级 Blob；
 * - IDB 适配器：降级路径，仅读写 imageBlobs / modelBlobs，不触碰 OPFS（SAHPool 冲突禁写）。
 *
 * 两个适配器都满足 T01 冻结的 BinaryPorts 签名；缺失语义严格区分
 * IMAGE_NOT_FOUND / MODEL_NOT_FOUND，删除与回迁幂等；异常统一经
 * toStorageError / toPersistenceError 归一化为 AppError（AbortError 原样上抛）。
 */
import { errImageNotFound, errInvalidParams, errModelNotFound } from '@shared/errors';
import type { ImageId, ModelId } from '@shared/types';
import { assertPrimaryWritable } from './capabilities';
import { getDb, toPersistenceError, toStorageError } from './db';
import type { VisionStudioDatabase } from './db';
import {
  hasOpfs,
  listOpfsIds,
  opfsKey,
  readOpfsBlob,
  readOpfsBytes,
  removeOpfs,
  writeStreamToOpfs,
} from './opfs';
import type { BinaryPorts } from './ports';

/** image id → OPFS 相对路径。 */
function imagePath(id: ImageId): string {
  return `images/${opfsKey(id)}`;
}

/** model id → OPFS 相对路径。 */
function modelPath(id: ModelId): string {
  return `models/${opfsKey(id)}.onnx`;
}

/** 取消检查：AbortError 由 DOMException 原样上抛，调用方静默处理。 */
function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted === true) {
    throw new DOMException('aborted', 'AbortError');
  }
}

/** 是否为 AbortError（归一化边界必须放行）。 */
function isAbortError(error: unknown): boolean {
  return error instanceof DOMException && error.name === 'AbortError';
}

/** 把 Blob | ReadableStream 统一转成可读流；Blob.stream() 不产生堆内大数组。 */
function asStream(data: Blob | ReadableStream<Uint8Array>): ReadableStream<Uint8Array> {
  if (typeof Blob !== 'undefined' && data instanceof Blob) {
    return data.stream();
  }
  return data as ReadableStream<Uint8Array>;
}

/** 分块 Uint8Array → ArrayBuffer，满足 BlobPart/类型约束且不产生整文件大数组。 */
function toBlobPart(value: Uint8Array): BlobPart {
  return value.buffer.slice(value.byteOffset, value.byteOffset + value.byteLength) as ArrayBuffer;
}

/** IDB 读写统一入口，异常归一化。 */
async function withIdb<T>(operation: (db: VisionStudioDatabase) => Promise<T>): Promise<T> {
  try {
    const db = await getDb();
    return await operation(db);
  } catch (error) {
    if (isAbortError(error)) {
      throw error;
    }
    throw toPersistenceError(error);
  }
}

/** 读降级图像 Blob（不存在返回 undefined）。 */
function readFallbackImage(id: ImageId): Promise<Blob | undefined> {
  return withIdb(async (db) => {
    const record = await db.get('imageBlobs', id);
    return record?.blob;
  });
}

/** 读降级模型 Blob（不存在返回 undefined）。 */
function readFallbackModel(id: ModelId): Promise<Blob | undefined> {
  return withIdb(async (db) => {
    const record = await db.get('modelBlobs', id);
    return record?.blob;
  });
}

/** 删除降级图像记录（幂等）。 */
function deleteFallbackImage(id: ImageId): Promise<void> {
  return withIdb(async (db) => {
    await db.delete('imageBlobs', id);
  });
}

/** 删除降级模型记录（幂等）。 */
function deleteFallbackModel(id: ModelId): Promise<void> {
  return withIdb(async (db) => {
    await db.delete('modelBlobs', id);
  });
}

/** 读降级 Blob → 写 OPFS → 校验字节数 → 删降级记录；每一步都按 id 幂等。 */
async function promoteImageToOpfs(id: ImageId): Promise<void> {
  assertPrimaryWritable();
  const blob = await readFallbackImage(id);
  if (blob === undefined) {
    return;
  }
  if (await hasOpfs(imagePath(id))) {
    // 目标已存在即视为已回迁，只清理降级副本
    await deleteFallbackImage(id);
    return;
  }
  try {
    const written = await writeStreamToOpfs(imagePath(id), blob.stream());
    if (written !== blob.size) {
      throw errInvalidParams(`降级图像回迁字节数不符：${written} != ${blob.size}`);
    }
  } catch (error) {
    if (isAbortError(error)) {
      throw error;
    }
    throw toStorageError(error);
  }
  await deleteFallbackImage(id);
}

/** 读降级模型 Blob → 写 OPFS → 校验字节数 → 删降级记录；每一步都按 id 幂等。 */
async function promoteModelToOpfs(id: ModelId): Promise<void> {
  assertPrimaryWritable();
  const blob = await readFallbackModel(id);
  if (blob === undefined) {
    return;
  }
  if (await hasOpfs(modelPath(id))) {
    await deleteFallbackModel(id);
    return;
  }
  try {
    const written = await writeStreamToOpfs(modelPath(id), blob.stream());
    if (written !== blob.size) {
      throw errInvalidParams(`降级模型回迁字节数不符：${written} != ${blob.size}`);
    }
  } catch (error) {
    if (isAbortError(error)) {
      throw error;
    }
    throw toStorageError(error);
  }
  await deleteFallbackModel(id);
}

/**
 * 创建 OPFS 主适配器：二进制文件落 OPFS，降级 store 仅作为待回迁副本。
 * putModelBytes 的 expectedBytes 仅作契约占位（体积校验由 saveBuiltinModelStream 负责），
 * 迁移/重下场景允许预期值与真实值有小幅偏差。
 */
export function createOpfsBinaryAdapter(): BinaryPorts {
  return {
    async putImageBlob(id: ImageId, data: Blob | ReadableStream<Uint8Array>, _sizeBytes: number): Promise<void> {
      assertPrimaryWritable();
      await writeStreamToOpfs(imagePath(id), asStream(data));
    },

    async getImageBlob(id: ImageId): Promise<Blob> {
      if (!(await hasOpfs(imagePath(id)))) {
        throw errImageNotFound(id);
      }
      return readOpfsBlob(imagePath(id));
    },

    async hasImageBlob(id: ImageId): Promise<boolean> {
      return hasOpfs(imagePath(id));
    },

    async deleteImageBlob(id: ImageId): Promise<void> {
      await removeOpfs(imagePath(id));
      await deleteFallbackImage(id);
    },

    async putModelBytes(
      id: ModelId,
      body: ReadableStream<Uint8Array>,
      _expectedBytes: number,
      onChunk?: (received: number) => void,
      signal?: AbortSignal,
    ): Promise<number> {
      assertPrimaryWritable();
      throwIfAborted(signal);
      const written = await writeStreamToOpfs(modelPath(id), body, (received) => {
        throwIfAborted(signal);
        onChunk?.(received);
      });
      throwIfAborted(signal);
      return written;
    },

    async getModelBytes(id: ModelId): Promise<Uint8Array> {
      if (!(await hasOpfs(modelPath(id)))) {
        throw errModelNotFound(id);
      }
      return readOpfsBytes(modelPath(id));
    },

    async deleteModelBytes(id: ModelId): Promise<void> {
      await removeOpfs(modelPath(id));
      await deleteFallbackModel(id);
    },

    async listFallbackImageIds(): Promise<ImageId[]> {
      return withIdb(async (db) => db.getAllKeys('imageBlobs'));
    },

    async listFallbackModelIds(): Promise<ModelId[]> {
      return withIdb(async (db) => db.getAllKeys('modelBlobs'));
    },

    async promoteFallbackImage(id: ImageId): Promise<void> {
      await promoteImageToOpfs(id);
    },

    async promoteFallbackModel(id: ModelId): Promise<void> {
      await promoteModelToOpfs(id);
    },

    async listOpfsImageIds(): Promise<ImageId[]> {
      return listOpfsIds('images');
    },

    async listOpfsModelIds(): Promise<ModelId[]> {
      return listOpfsIds('models');
    },
  };
}

/** 把 ReadableStream 组装为 Blob（IDB 降级 store 需要完整 Blob 值）。 */
async function streamToBlob(body: ReadableStream<Uint8Array>, signal?: AbortSignal): Promise<Blob> {
  throwIfAborted(signal);
  const chunks: BlobPart[] = [];
  const reader = body.getReader();
  try {
    for (;;) {
      throwIfAborted(signal);
      const { done, value } = await reader.read();
      if (done) {
        break;
      }
      if (value === undefined || value.byteLength === 0) {
        continue;
      }
      chunks.push(toBlobPart(value));
    }
  } catch (error) {
    if (isAbortError(error)) {
      throw error;
    }
    throw toPersistenceError(error);
  } finally {
    try {
      reader.releaseLock();
    } catch {
      // reader 已释放时忽略
    }
  }
  return new Blob(chunks);
}

/**
 * 创建 IndexedDB 降级适配器：只写 imageBlobs / modelBlobs。
 * SAHPool 冲突或 OPFS 不可用时由 T05 注册；不触碰 OPFS，故 promote* 恒为空操作，
 * listOpfs* 返回空数组（对账据此跳过 OPFS 侧孤儿文件判定）。
 */
export function createIdbBinaryAdapter(): BinaryPorts {
  return {
    async putImageBlob(id: ImageId, data: Blob | ReadableStream<Uint8Array>, _sizeBytes: number): Promise<void> {
      const blob = typeof Blob !== 'undefined' && data instanceof Blob
        ? data
        : await streamToBlob(data as ReadableStream<Uint8Array>);
      await withIdb(async (db) => {
        await db.put('imageBlobs', { id, blob });
      });
    },

    async getImageBlob(id: ImageId): Promise<Blob> {
      const blob = await readFallbackImage(id);
      if (blob === undefined) {
        throw errImageNotFound(id);
      }
      return blob;
    },

    async hasImageBlob(id: ImageId): Promise<boolean> {
      return (await readFallbackImage(id)) !== undefined;
    },

    async deleteImageBlob(id: ImageId): Promise<void> {
      await deleteFallbackImage(id);
    },

    async putModelBytes(
      id: ModelId,
      body: ReadableStream<Uint8Array>,
      _expectedBytes: number,
      onChunk?: (received: number) => void,
      signal?: AbortSignal,
    ): Promise<number> {
      // 逐块回调进度，但只在 IDB 事务写 Blob 时聚合一次，避免中间态半截记录
      throwIfAborted(signal);
      const chunks: BlobPart[] = [];
      let received = 0;
      const reader = body.getReader();
      try {
        for (;;) {
          throwIfAborted(signal);
          const { done, value } = await reader.read();
          if (done) {
            break;
          }
          if (value === undefined || value.byteLength === 0) {
            continue;
          }
          chunks.push(toBlobPart(value));
          received += value.byteLength;
          onChunk?.(received);
        }
      } catch (error) {
        if (isAbortError(error)) {
          throw error;
        }
        throw toPersistenceError(error);
      } finally {
        try {
          reader.releaseLock();
        } catch {
          // reader 已释放时忽略
        }
      }
      throwIfAborted(signal);
      await withIdb(async (db) => {
        await db.put('modelBlobs', { id, blob: new Blob(chunks) });
      });
      return received;
    },

    async getModelBytes(id: ModelId): Promise<Uint8Array> {
      const blob = await readFallbackModel(id);
      if (blob === undefined) {
        throw errModelNotFound(id);
      }
      try {
        return new Uint8Array(await blob.arrayBuffer());
      } catch (error) {
        if (isAbortError(error)) {
          throw error;
        }
        throw toPersistenceError(error);
      }
    },

    async deleteModelBytes(id: ModelId): Promise<void> {
      await deleteFallbackModel(id);
    },

    async listFallbackImageIds(): Promise<ImageId[]> {
      return withIdb(async (db) => db.getAllKeys('imageBlobs'));
    },

    async listFallbackModelIds(): Promise<ModelId[]> {
      return withIdb(async (db) => db.getAllKeys('modelBlobs'));
    },

    async promoteFallbackImage(_id: ImageId): Promise<void> {
      // 无 OPFS 主路径可回迁，保持幂等空操作
    },

    async promoteFallbackModel(_id: ModelId): Promise<void> {
      // 无 OPFS 主路径可回迁，保持幂等空操作
    },

    async listOpfsImageIds(): Promise<ImageId[]> {
      return [];
    },

    async listOpfsModelIds(): Promise<ModelId[]> {
      return [];
    },
  };
}
