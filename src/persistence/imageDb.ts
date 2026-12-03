/**
 * 图像资产持久化模块（images/thumbs 两 store 联动，删除时级联 annotations）：
 * 单图入库（校验→解码测尺寸→缩略图→单事务写）、批量导入（并发 4/批 + 进度钩子 + 取消）、
 * 元数据/Blob 查询、级联删除、计数。
 * 流程冻结见 ARCHITECTURE.md 3.1 时序图。
 */
import {
  IMPORT_CONCURRENCY,
  MAX_IMAGE_SIZE_BYTES,
  SUPPORTED_IMAGE_EXTENSIONS,
  SUPPORTED_IMAGE_MIME_TYPES,
} from '@shared/constants';
import { errFileTooLarge, errImageNotFound, errUnsupportedFormat, toAppError } from '@shared/errors';
import type {
  AppError,
  ImageAssetMeta,
  ImageId,
  ImageSourceId,
  ProjectId,
} from '@shared/types';
import { newId, nowIso } from '@shared/utils/id';
import { getDb, toPersistenceError } from './db';
import type { ImageRecord } from './db';
import { createThumb } from './thumbnail';

/** 支持的扩展名 → MIME 映射（file.type 缺失时按扩展名兜底）。 */
const EXTENSION_TO_MIME: Readonly<Record<string, string>> = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.bmp': 'image/bmp',
  '.webp': 'image/webp',
};

/** 获取文件扩展名（小写、含点；无扩展名返回空串）。 */
function fileExtension(fileName: string): string {
  const dotIndex = fileName.lastIndexOf('.');
  return dotIndex >= 0 ? fileName.slice(dotIndex).toLowerCase() : '';
}

/**
 * 图像文件校验：格式白名单（MIME 优先、扩展名兜底）+ 单图 ≤ MAX_IMAGE_SIZE_BYTES（50MB）。
 * 返回归一化后的 MIME 类型；格式不符抛 UNSUPPORTED_FORMAT，超限抛 FILE_TOO_LARGE。
 */
function assertImageSupported(file: File): string {
  const extension = fileExtension(file.name);
  const mimeOk =
    (file.type !== '' && SUPPORTED_IMAGE_MIME_TYPES.includes(file.type)) ||
    (file.type === '' && SUPPORTED_IMAGE_EXTENSIONS.includes(extension));
  if (!mimeOk) {
    throw errUnsupportedFormat(`${file.name}：type=${file.type || extension || '未知'}`);
  }
  if (file.size > MAX_IMAGE_SIZE_BYTES) {
    throw errFileTooLarge(`${file.name}：${file.size} 字节 > 上限 ${MAX_IMAGE_SIZE_BYTES}`);
  }
  return file.type !== '' ? file.type : (EXTENSION_TO_MIME[extension] ?? 'application/octet-stream');
}

/** 解码图像并测得原始像素尺寸；解码失败抛 AppError{code:'UNSUPPORTED_FORMAT'}。 */
async function measureImage(file: File): Promise<{ width: number; height: number }> {
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw errUnsupportedFormat(`${file.name}：无法解码（${message}）`);
  }
  const size = { width: bitmap.width, height: bitmap.height };
  bitmap.close();
  return size;
}

/** 剥离 images 记录中的 Blob，得到可安全进入 React 状态的元数据。 */
function toImageMeta(record: ImageRecord): ImageAssetMeta {
  return {
    id: record.id,
    projectId: record.projectId,
    sourceId: record.sourceId,
    fileName: record.fileName,
    width: record.width,
    height: record.height,
    sizeBytes: record.sizeBytes,
    mimeType: record.mimeType,
    createdAt: record.createdAt,
    thumbWidth: record.thumbWidth,
    thumbHeight: record.thumbHeight,
  };
}

/**
 * 单图入库：校验（格式/≤50MB）→解码测尺寸→生成缩略图→元数据+原图+缩略图单事务写入。
 * 任何一步失败抛 AppError（UNSUPPORTED_FORMAT / FILE_TOO_LARGE / QUOTA_EXCEEDED 等）。
 */
export async function putImage(
  input: { projectId: ProjectId; sourceId: ImageSourceId; file: File },
): Promise<ImageAssetMeta> {
  const { projectId, sourceId, file } = input;
  const mimeType = assertImageSupported(file);
  try {
    // 解码测尺寸与缩略图生成互不依赖，并行执行（各自独立解码位图）
    const [size, thumb] = await Promise.all([measureImage(file), createThumb(file)]);
    const meta: ImageAssetMeta = {
      id: newId(),
      projectId,
      sourceId,
      fileName: file.name,
      width: size.width,
      height: size.height,
      sizeBytes: file.size,
      mimeType,
      createdAt: nowIso(),
      thumbWidth: thumb.thumbWidth,
      thumbHeight: thumb.thumbHeight,
    };
    // 红线：图像记录（含 blob）+ 缩略图合并进单事务
    const db = await getDb();
    const tx = db.transaction(['images', 'thumbs'], 'readwrite');
    const imageRecord: ImageRecord = { ...meta, blob: file };
    tx.objectStore('images').put(imageRecord);
    tx.objectStore('thumbs').put({ id: meta.id, blob: thumb.blob });
    await tx.done;
    return meta;
  } catch (error) {
    throw toPersistenceError(error);
  }
}

/**
 * 批量导入：每批 IMPORT_CONCURRENCY（4）张并发推进，不阻塞 UI；
 * 每张完成触发 onItemDone(done, total, currentFileName)。
 * signal 中止后不再开启新批次、未开始的文件静默跳过（CANCELLED 不算失败）；
 * 单张失败（格式/超限/解码）计入 failed，不中断其余文件。永不抛出。
 */
export async function importImages(
  projectId: ProjectId,
  files: File[],
  sourceId: ImageSourceId,
  hooks?: {
    onItemDone?: (done: number, total: number, current: string) => void;
    signal?: AbortSignal;
  },
): Promise<{ ok: ImageAssetMeta[]; failed: { file: File; error: AppError }[] }> {
  const signal = hooks?.signal;
  const onItemDone = hooks?.onItemDone;
  const ok: ImageAssetMeta[] = [];
  const failed: { file: File; error: AppError }[] = [];
  let done = 0;
  const total = files.length;

  /** 单张 worker：完成即推进度；失败进 failed 列表，绝不外抛。 */
  const worker = async (file: File): Promise<void> => {
    if (signal?.aborted === true) {
      return; // 已取消：剩余任务静默跳过
    }
    try {
      ok.push(await putImage({ projectId, sourceId, file }));
    } catch (error) {
      failed.push({ file, error: toAppError(error) });
    } finally {
      done += 1;
      onItemDone?.(done, total, file.name);
    }
  };

  for (let start = 0; start < total; start += IMPORT_CONCURRENCY) {
    if (signal?.aborted === true) {
      break; // 已取消：不再开启新批次，静默返回已完成部分
    }
    const batch = files.slice(start, start + IMPORT_CONCURRENCY);
    await Promise.all(batch.map((file) => worker(file)));
  }
  return { ok, failed };
}

/** 项目全部图像元数据（projectId 索引查询，按 createdAt 降序）。 */
export async function listImageAssets(projectId: ProjectId): Promise<ImageAssetMeta[]> {
  try {
    const db = await getDb();
    const records = await db.getAllFromIndex('images', 'projectId', projectId);
    return records.map(toImageMeta).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  } catch (error) {
    throw toPersistenceError(error);
  }
}

/** 按 id 取图像元数据（不含 Blob）；不存在返回 undefined。 */
export async function getImageMeta(id: ImageId): Promise<ImageAssetMeta | undefined> {
  try {
    const db = await getDb();
    const record = await db.get('images', id);
    return record === undefined ? undefined : toImageMeta(record);
  } catch (error) {
    throw toPersistenceError(error);
  }
}

/** 取图像原始 Blob；不存在抛 AppError{code:'IMAGE_NOT_FOUND'}。 */
export async function getImageBlob(id: ImageId): Promise<Blob> {
  try {
    const db = await getDb();
    const record = await db.get('images', id);
    if (record === undefined) {
      throw errImageNotFound(id);
    }
    return record.blob;
  } catch (error) {
    throw toPersistenceError(error);
  }
}

/** 取缩略图 Blob；不存在返回 undefined。 */
export async function getThumbBlob(id: ImageId): Promise<Blob | undefined> {
  try {
    const db = await getDb();
    const record = await db.get('thumbs', id);
    return record === undefined ? undefined : record.blob;
  } catch (error) {
    throw toPersistenceError(error);
  }
}

/**
 * 级联删除单张图像：该图全部标注 + 缩略图 + 原图，合并进单事务。
 * 图像不存在抛 AppError{code:'IMAGE_NOT_FOUND'}。
 */
export async function deleteImage(id: ImageId): Promise<void> {
  try {
    const db = await getDb();
    const tx = db.transaction(['images', 'thumbs', 'annotations'], 'readwrite');
    const images = tx.objectStore('images');
    const thumbs = tx.objectStore('thumbs');
    const annotations = tx.objectStore('annotations');
    const record = await images.get(id);
    if (record === undefined) {
      await tx.done;
      throw errImageNotFound(id);
    }
    // 该图全部标注（游标批量删除，同事务）
    let cursor = await annotations.index('imageId').openCursor(id);
    while (cursor !== null) {
      await cursor.delete();
      cursor = await cursor.continue();
    }
    await thumbs.delete(id);
    await images.delete(id);
    await tx.done;
  } catch (error) {
    throw toPersistenceError(error);
  }
}

/** 项目图像计数（projectId 索引 count）。 */
export async function countImages(projectId: ProjectId): Promise<number> {
  try {
    const db = await getDb();
    return await db.countFromIndex('images', 'projectId', projectId);
  } catch (error) {
    throw toPersistenceError(error);
  }
}

/**
 * 某源下全部图像元数据（sourceId 索引查询，按 createdAt 降序）。
 * v1.3 新增；sourceDb 通过 re-export 透出本实现，避免双实现漂移。
 */
export async function listImagesBySource(sourceId: ImageSourceId): Promise<ImageAssetMeta[]> {
  try {
    const db = await getDb();
    const records = await db.getAllFromIndex('images', 'sourceId', sourceId);
    return records.map(toImageMeta).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  } catch (error) {
    throw toPersistenceError(error);
  }
}

/** 某源下图像计数（sourceId 索引 count）。 */
export async function countImagesBySource(sourceId: ImageSourceId): Promise<number> {
  try {
    const db = await getDb();
    return await db.countFromIndex('images', 'sourceId', sourceId);
  } catch (error) {
    throw toPersistenceError(error);
  }
}
