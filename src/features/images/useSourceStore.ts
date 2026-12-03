/**
 * useSourceStore —— 图像源 store（v1.3 新增；契约 shared/contracts/stores.ts ImageSourceStore）。
 *
 * 职责：当前项目的图像源列表、当前选中源、源 CRUD 与级联删除联动。
 * 红线：
 * - 组件零 IndexedDB 直触：本 store 是 @persistence 源 API 的唯一消费层；
 * - 项目归属取模块级 lastLoadedSourceProjectId（由 loadForProject 写入），
 *   同时充当竞态 token：快速切 A→B→A 时晚到的 A/B 旧结果一律丢弃；
 * - 错误经 toAppError → uiStore.toast 收敛；非 React 环境文案用全局 t()；
 * - 删除源后联动清 pipeline 显式输入 / image 选中态，并刷新项目统计；
 *   projectStore 仅在 deleteSource 内动态 import，避免静态初始化环。
 */
import { create } from 'zustand';
import {
  countImagesBySource,
  createSource as dbCreateSource,
  deleteSourceCascade,
  listSources,
  renameSource as dbRenameSource,
} from '@persistence';
import { errInvalidParams, errProjectNotFound, toAppError } from '@shared/errors';
import { MESSAGES } from '@shared/constants/messages';
import { t } from '@shared/i18n';
import { useUiStore } from '@shared/stores/uiStore';
import type { ImageSource, ProjectId } from '@shared/types';
import type { ImageSourceStore } from '@shared/contracts/stores';
import { useImageStore } from './useImageStore';
import { usePipelineStore } from '../pipeline/usePipelineStore';

/** 最近一次 loadForProject 的项目 id（模块级竞态 token + CRUD 归属上下文）。 */
let lastLoadedSourceProjectId: ProjectId | null = null;

/**
 * CRUD 入口的归属项目守卫。
 * 无源上下文时提示「请先选择或创建项目」并抛 AppError（契约要求 createSource 返回 ImageSource，
 * 无法以 void 静默返回）。
 */
function requireProject(): ProjectId {
  const projectId = lastLoadedSourceProjectId;
  if (projectId === null) {
    useUiStore.getState().toast(MESSAGES.PROJECT_NOT_SELECTED, 'warning');
    throw errProjectNotFound('useSourceStore: no source context loaded');
  }
  return projectId;
}

/**
 * useSourceStore —— 图像源状态（全局单例 store）。
 * - loadForProject：列出项目源并自动选中 isDefault 源（竞态丢弃过期结果）；
 * - createSource / renameSource：持久化成功后就地更新列表并 toast；
 * - deleteSource：二次确认 → 单事务级联 → 清运行输入/图片选中 → 重载并刷新统计；
 * - selectSource：覆盖当前源（UI 两级导航）；clear：切项目/删项目时清空上下文。
 */
export const useSourceStore = create<ImageSourceStore>()((set, get) => ({
  sources: [],
  currentSourceId: null,
  status: 'idle',

  loadForProject: async (projectId) => {
    // 先写 token 再发请求：任何在途的旧项目结果返回后都会因 token 不等被丢弃
    lastLoadedSourceProjectId = projectId;
    set({ sources: [], currentSourceId: null, status: 'loading' });
    try {
      const sources = await listSources(projectId);
      if (lastLoadedSourceProjectId !== projectId) {
        return;
      }
      // 默认源与 name 无关（可重命名、en-US 文案不同），只认 isDefault；
      // 异常数据无默认源时降级取第一条，保证 UI 不落死空态。
      const defaultSource = sources.find((source) => source.isDefault) ?? sources[0] ?? null;
      set({
        sources,
        currentSourceId: defaultSource === null ? null : defaultSource.id,
        status: 'ready',
      });
    } catch (error) {
      if (lastLoadedSourceProjectId !== projectId) {
        return;
      }
      set({ status: 'error' });
      useUiStore.getState().toast(toAppError(error).message, 'error');
    }
  },

  createSource: async (name, kind) => {
    const projectId = requireProject();
    const trimmed = name.trim();
    if (trimmed.length === 0) {
      const message = t('sources.nameEmpty');
      useUiStore.getState().toast(message, 'warning');
      throw errInvalidParams(message);
    }
    try {
      const source = await dbCreateSource(projectId, trimmed, kind);
      // 异步期间切项目：新源属于旧项目，不写进当前列表（但入库已完成）
      if (lastLoadedSourceProjectId === projectId) {
        set((s) => ({ sources: [...s.sources, source] }));
      }
      useUiStore.getState().toast(t('sources.created'));
      return source;
    } catch (error) {
      const appError = toAppError(error);
      useUiStore.getState().toast(appError.message, 'error');
      // 契约返回 ImageSource：toast 后 rethrow，由调用方决定是否保持对话框打开
      throw appError;
    }
  },

  renameSource: async (id, name) => {
    const trimmed = name.trim();
    if (trimmed.length === 0) {
      useUiStore.getState().toast(t('sources.nameEmpty'), 'warning');
      return;
    }
    try {
      const renamed = await dbRenameSource(id, trimmed);
      if (lastLoadedSourceProjectId === renamed.projectId) {
        set((s) => ({
          sources: s.sources.map((source) => (source.id === id ? renamed : source)),
        }));
      }
      useUiStore.getState().toast(t('sources.renamed'));
    } catch (error) {
      useUiStore.getState().toast(toAppError(error).message, 'error');
    }
  },

  deleteSource: async (id) => {
    const target: ImageSource | undefined = get().sources.find((source) => source.id === id);
    if (target === undefined) {
      return;
    }
    // 默认源不可删除：与 name 无关，只认 isDefault（持久化层亦会拒绝）
    if (target.isDefault) {
      useUiStore.getState().toast(t('sources.defaultNotDeletable'), 'warning');
      return;
    }
    const projectId: ProjectId = target.projectId;
    // 计数仅用于确认文案；查询失败降级为 0，不阻断删除
    let count = 0;
    try {
      count = await countImagesBySource(id);
    } catch {
      count = 0;
    }
    const confirmed = await useUiStore.getState().confirm({
      title: t('sources.delete'),
      content: t('sources.deleteConfirm', { name: target.name, count }),
      confirmText: t('common.delete'),
      destructive: true,
    });
    if (!confirmed) {
      return;
    }
    try {
      const { imageIds } = await deleteSourceCascade(id);
      // 以下两项按 id 精确匹配：即使异步期间切了项目，也不误伤新项目状态
      const pipeline = usePipelineStore.getState();
      if (pipeline.inputSourceId === id) {
        pipeline.setRunInput(null, null);
      }
      const deletedIds = new Set(imageIds);
      const selectedId = useImageStore.getState().selectedId;
      if (selectedId !== null && deletedIds.has(selectedId)) {
        useImageStore.getState().selectImage(null);
      }
      // 仅当仍停留在该源所属项目时重载列表并重选默认源；
      // 已切项目则保留新项目刚载入的 sources，不回写旧项目数据。
      if (lastLoadedSourceProjectId === projectId) {
        await get().loadForProject(projectId);
      }
      useUiStore.getState().toast(t('sources.deleted'));
      // 动态 import 打断 projectStore → sourceStore → projectStore 的静态初始化环
      const { useProjectStore } = await import('../projects/useProjectStore');
      await useProjectStore.getState().refreshStats(projectId);
    } catch (error) {
      useUiStore.getState().toast(toAppError(error).message, 'error');
    }
  },

  selectSource: (id) => set({ currentSourceId: id }),

  clear: () => {
    lastLoadedSourceProjectId = null;
    set({ sources: [], currentSourceId: null, status: 'idle' });
  },
}));
