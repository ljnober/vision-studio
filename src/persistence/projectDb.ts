/**
 * 项目持久化模块（projects store）：
 * CRUD、画布图结构防抖保存（300ms）、级联删除（图像+缩略图+标注+模型）、统计重算。
 * 红线：写 projects 前先读改写整对象（IDB 无局部更新）；级联删除在单事务内完成。
 */
import { DEFAULT_PROJECT_LABELS, GRAPH_SAVE_DEBOUNCE_MS } from '@shared/constants';
import { errInvalidParams, errProjectNotFound } from '@shared/errors';
import type {
  ImageSource,
  PipelineGraph,
  Project,
  ProjectId,
  ProjectStats,
} from '@shared/types';
import { newId, nowIso } from '@shared/utils/id';
import { getDb, toPersistenceError } from './db';

/**
 * 创建项目：labels 初始化为 DEFAULT_PROJECT_LABELS（['目标']），graph 为空图，stats 归零。
 * 名称去首尾空白后不得为空，否则抛 AppError{code:'INVALID_PARAMS'}。
 */
export async function createProject(name: string): Promise<Project> {
  const trimmed = name.trim();
  if (trimmed.length === 0) {
    throw errInvalidParams(`项目名称不能为空（收到"${name}"）`);
  }
  const now = nowIso();
  const project: Project = {
    id: newId(),
    name: trimmed,
    createdAt: now,
    updatedAt: now,
    graph: { nodes: [], edges: [] },
    labels: [...DEFAULT_PROJECT_LABELS],
    stats: { imageCount: 0, nodeCount: 0, annotationCount: 0, modelCount: 0 },
  };
  // v1.3：项目与默认图像源同一事务写入，避免"项目建成但无源"的中间态
  const defaultSource: ImageSource = {
    id: newId(),
    projectId: project.id,
    name: '默认图像源',
    kind: 'gallery',
    isDefault: true,
    createdAt: now,
  };
  try {
    const db = await getDb();
    const tx = db.transaction(['projects', 'imageSources'], 'readwrite');
    tx.objectStore('projects').put(project);
    tx.objectStore('imageSources').put(defaultSource);
    await tx.done;
  } catch (error) {
    throw toPersistenceError(error);
  }
  return project;
}

/** 全量项目列表（按 updatedAt 降序；ISO 字符串字典序即时间序）。 */
export async function listProjects(): Promise<Project[]> {
  try {
    const db = await getDb();
    const all = await db.getAll('projects');
    return all.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  } catch (error) {
    throw toPersistenceError(error);
  }
}

/** 按 id 取项目；不存在返回 undefined。 */
export async function getProject(id: ProjectId): Promise<Project | undefined> {
  try {
    const db = await getDb();
    return await db.get('projects', id);
  } catch (error) {
    throw toPersistenceError(error);
  }
}

/**
 * 全量覆盖写（自动刷新 updatedAt；createdAt 以库内现存记录为准）。
 * 项目不存在抛 AppError{code:'PROJECT_NOT_FOUND'}。
 */
export async function updateProject(p: Project): Promise<void> {
  try {
    const db = await getDb();
    const tx = db.transaction('projects', 'readwrite');
    // 红线：写 projects 前先读改写整对象
    const existing = await tx.store.get(p.id);
    if (existing === undefined) {
      throw errProjectNotFound(p.id);
    }
    await tx.store.put({ ...p, createdAt: existing.createdAt, updatedAt: nowIso() });
    await tx.done;
  } catch (error) {
    throw toPersistenceError(error);
  }
}

/**
 * 部分更新（name/labels/viewport 等任意字段），返回合并后的 Project。
 * 自动刷新 updatedAt；项目不存在抛 AppError{code:'PROJECT_NOT_FOUND'}。
 */
export async function patchProject(
  id: ProjectId,
  patch: Partial<Omit<Project, 'id' | 'createdAt'>>,
): Promise<Project> {
  try {
    const db = await getDb();
    const tx = db.transaction('projects', 'readwrite');
    const existing = await tx.store.get(id);
    if (existing === undefined) {
      throw errProjectNotFound(id);
    }
    const merged: Project = {
      ...existing,
      ...patch,
      id: existing.id,
      createdAt: existing.createdAt,
      updatedAt: nowIso(),
    };
    await tx.store.put(merged);
    await tx.done;
    return merged;
  } catch (error) {
    throw toPersistenceError(error);
  }
}

/** 画布结构防抖保存的挂起任务（每个 projectId 至多一条，新保存覆盖旧保存）。 */
interface PendingGraphSave {
  timer: ReturnType<typeof setTimeout>;
  resolve: () => void;
  reject: (error: unknown) => void;
}

/** 挂起的防抖保存表（模块级，key=projectId）。 */
const pendingGraphSaves = new Map<ProjectId, PendingGraphSave>();

/**
 * 画布结构保存（画布操作防抖 GRAPH_SAVE_DEBOUNCE_MS=300ms 后真正落库）。
 * 同一项目连续调用时仅保留最新 graph：旧 Promise 以 resolve 结束（被替换而非失败），
 * 新 Promise 在落库完成后 settle。落库采用读改写整对象并刷新 updatedAt；
 * 防抖窗口内项目已被删除时，删除获胜，静默 resolve。
 */
export function saveGraph(projectId: ProjectId, graph: PipelineGraph): Promise<void> {
  const pending = pendingGraphSaves.get(projectId);
  if (pending !== undefined) {
    clearTimeout(pending.timer);
    pending.resolve();
  }
  return new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      pendingGraphSaves.delete(projectId);
      void writeGraph(projectId, graph).then(resolve, reject);
    }, GRAPH_SAVE_DEBOUNCE_MS);
    pendingGraphSaves.set(projectId, { timer, resolve, reject });
  });
}

/** 防抖到期的实际落库：读改写整对象；配额/底层异常经 toPersistenceError 归一化。 */
async function writeGraph(projectId: ProjectId, graph: PipelineGraph): Promise<void> {
  try {
    const db = await getDb();
    const tx = db.transaction('projects', 'readwrite');
    const existing = await tx.store.get(projectId);
    if (existing === undefined) {
      // 防抖窗口内项目已被删除：删除获胜，静默结束
      await tx.done;
      return;
    }
    await tx.store.put({ ...existing, graph, updatedAt: nowIso() });
    await tx.done;
  } catch (error) {
    throw toPersistenceError(error);
  }
}

/**
 * 级联删除项目：图像 + 缩略图 + 标注 + 模型 + 项目本体，全部合并进单事务。
 * 项目不存在时幂等结束（不抛错），便于删除竞态与重复操作兜底。
 */
export async function deleteProject(id: ProjectId): Promise<void> {
  try {
    const db = await getDb();
    const tx = db.transaction(
      ['projects', 'imageSources', 'images', 'thumbs', 'annotations', 'models'],
      'readwrite',
    );
    const projects = tx.objectStore('projects');
    const imageSources = tx.objectStore('imageSources');
    const images = tx.objectStore('images');
    const thumbs = tx.objectStore('thumbs');
    const annotations = tx.objectStore('annotations');
    const models = tx.objectStore('models');

    // 该项目全部图像及其缩略图（逐条游标删除，均在同一事务内）
    let imageCursor = await images.index('projectId').openCursor(id);
    while (imageCursor !== null) {
      thumbs.delete(imageCursor.value.id);
      await imageCursor.delete();
      imageCursor = await imageCursor.continue();
    }
    // 该项目全部标注
    let annotationCursor = await annotations.index('projectId').openCursor(id);
    while (annotationCursor !== null) {
      await annotationCursor.delete();
      annotationCursor = await annotationCursor.continue();
    }
    // 该项目全部模型（二进制随记录一并删除）
    let modelCursor = await models.index('projectId').openCursor(id);
    while (modelCursor !== null) {
      await modelCursor.delete();
      modelCursor = await modelCursor.continue();
    }
    // 该项目全部图像源（v1.3：随项目一并删除）
    let sourceCursor = await imageSources.index('projectId').openCursor(id);
    while (sourceCursor !== null) {
      await sourceCursor.delete();
      sourceCursor = await sourceCursor.continue();
    }
    // 项目本体（幂等：不存在时 delete 为空操作）
    await projects.delete(id);
    await tx.done;
  } catch (error) {
    throw toPersistenceError(error);
  }
}

/**
 * 重算 stats 并回写，返回新 stats（imageCount/annotationCount/modelCount 走索引计数，
 * nodeCount 取 graph.nodes.length）。项目不存在抛 AppError{code:'PROJECT_NOT_FOUND'}；
 * 仅回写 stats，不刷新 updatedAt（避免统计操作扰动项目列表排序）。
 */
export async function refreshStats(projectId: ProjectId): Promise<ProjectStats> {
  try {
    const db = await getDb();
    const [imageCount, annotationCount, modelCount] = await Promise.all([
      db.countFromIndex('images', 'projectId', projectId),
      db.countFromIndex('annotations', 'projectId', projectId),
      db.countFromIndex('models', 'projectId', projectId),
    ]);
    const tx = db.transaction('projects', 'readwrite');
    const existing = await tx.store.get(projectId);
    if (existing === undefined) {
      throw errProjectNotFound(projectId);
    }
    const stats: ProjectStats = {
      imageCount,
      nodeCount: existing.graph.nodes.length,
      annotationCount,
      modelCount,
    };
    // 红线：读改写整对象
    await tx.store.put({ ...existing, stats });
    await tx.done;
    return stats;
  } catch (error) {
    throw toPersistenceError(error);
  }
}
