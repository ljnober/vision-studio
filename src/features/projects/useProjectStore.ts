/**
 * useProjectStore —— 项目 store（T12，签名以冻结契约 shared/contracts/stores.ts 的 ProjectStore 为准）。
 * 职责：项目列表、当前项目、CRUD、selectProject 联动（imageStore/annotateStore/pipelineStore）。
 * 红线：组件零 IndexedDB 直触（本 store 是 @persistence 项目 API 唯一消费层）；
 * 错误一律 uiStore.toast 消费 AppError；文案收敛 messages.ts。
 * init()：载列表 + 按 settingsStore.lastProjectId（T02 双写键）恢复上次项目。
 */
import { create } from 'zustand';
import {
  createProject as dbCreateProject,
  deleteProject as dbDeleteProject,
  listProjects,
  patchProject,
  refreshStats as dbRefreshStats,
} from '@persistence';
import { toAppError } from '@shared/errors';
import { MESSAGES } from '@shared/constants/messages';
import { newId } from '@shared/utils/id';
import { useUiStore } from '@shared/stores/uiStore';
import { useSettingsStore } from '@shared/stores/settingsStore';
import { useImageStore } from '../images/useImageStore';
import { useAnnotateStore } from '../annotate/useAnnotateStore';
import type { ProjectId } from '@shared/types';
import type { ProjectStore } from '@shared/contracts/stores';

/** 最近一次 init/load 的会话序号（StrictMode 双挂载/竞态丢弃过期结果）。 */
let initSeq = 0;

/**
 * useProjectStore —— 项目状态（全局单例 store）。
 * - init：App 挂载调用一次；载列表并恢复 settingsStore.lastProjectId 对应项目；
 * - selectProject：三 store 联动入口（image/annotate/pipeline，pipeline 留 T13 接线 TODO）；
 * - createProject：成功后自动 selectProject（新建即进入工作上下文）；
 * - deleteProject：二次确认由 UI 层负责，本 action 只做删除+联动清理+统计；
 * - refreshStats：图像/标注/模型增删后由相应 store 调用，重算 stats 并回写列表。
 */
export const useProjectStore = create<ProjectStore>()((set, get) => ({
  projects: [],
  currentId: null,
  status: 'idle',

  init: async () => {
    const seq = ++initSeq;
    set({ status: 'loading' });
    try {
      const projects = await listProjects();
      if (seq !== initSeq) {
        return; // 过期结果丢弃
      }
      set({ projects, status: 'ready' });
      // 恢复上次项目（settingsStore persist 双写键，T02 建立）
      const lastId = useSettingsStore.getState().lastProjectId;
      const exists = lastId !== null && projects.some((p) => p.id === lastId);
      if (exists && lastId !== null) {
        await get().selectProject(lastId);
      } else if (lastId !== null && !exists) {
        // 上次项目已被删除（如其他标签页）：清偏好，落空态
        useSettingsStore.getState().setLastProject(null);
      }
    } catch (error) {
      if (seq !== initSeq) {
        return;
      }
      set({ status: 'error' });
      useUiStore.getState().toast(toAppError(error).message, 'error');
    }
  },

  createProject: async (name: string) => {
    const project = await dbCreateProject(name); // 空名抛 AppError（持久层校验）
    set((s) => ({
      // listProjects 按 updatedAt 降序：新建必然排最前
      projects: [project, ...s.projects],
    }));
    useUiStore.getState().toast(MESSAGES.PROJECT_CREATED);
    await get().selectProject(project.id);
    return project;
  },

  renameProject: async (id: ProjectId, name: string) => {
    try {
      const trimmed = name.trim();
      if (trimmed.length === 0) {
        useUiStore.getState().toast('项目名称不能为空', 'warning');
        return;
      }
      const merged = await patchProject(id, { name: trimmed });
      set((s) => ({
        projects: s.projects
          .map((p) => (p.id === id ? merged : p))
          // 重命名刷新 updatedAt，保持降序视图一致
          .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)),
      }));
      useUiStore.getState().toast(MESSAGES.PROJECT_RENAMED);
    } catch (error) {
      useUiStore.getState().toast(toAppError(error).message, 'error');
    }
  },

  deleteProject: async (id: ProjectId) => {
    const wasCurrent = get().currentId === id;
    try {
      await dbDeleteProject(id);
      set((s) => {
        const rest = s.projects.filter((p) => p.id !== id);
        return {
          projects: rest,
          // 删除的是当前项目：上下文落空（或自动切到最新一个，落空更安全直观）
          currentId: wasCurrent ? null : s.currentId,
        };
      });
      if (wasCurrent) {
        // 清理三个功能 store 的项目上下文
        useImageStore.getState().clear();
        useAnnotateStore.getState().resetForProject(null);
        useSettingsStore.getState().setLastProject(null);
        // TODO(T13 接线): usePipelineStore.getState().clear();（T09 落地后统一接线）
      }
      useUiStore.getState().toast(MESSAGES.PROJECT_DELETED);
    } catch (error) {
      useUiStore.getState().toast(toAppError(error).message, 'error');
    }
  },

  selectProject: async (id: ProjectId) => {
    const known = get().projects.some((p) => p.id === id);
    if (!known) {
      // 防御：列表外 id（如恢复竞态）先拉详情确认存在
      try {
        const { getProject } = await import('@persistence');
        const detail = await getProject(id);
        if (detail === undefined) {
          useUiStore.getState().toast(MESSAGES.PROJECT_NOT_SELECTED, 'warning');
          return;
        }
        set((s) => ({ projects: [detail, ...s.projects] }));
      } catch (error) {
        useUiStore.getState().toast(toAppError(error).message, 'error');
        return;
      }
    }
    set({ currentId: id });
    useSettingsStore.getState().setLastProject(id);
    // 三 store 联动（契约 stores.ts ProjectStore.selectProject 注释约定）
    await useImageStore.getState().loadForProject(id);
    useAnnotateStore.getState().resetForProject(id);
    // TODO(T13 接线): usePipelineStore.getState().loadForProject(graph)——
    //   T09 pipelineStore 未落地；届时在此处取本项目 graph（projects 列表内已含）
    //   调 usePipelineStore.getState().loadForProject(project.graph) 即可。
    void newId; // 保持 id 工具引用（P1 项目内生成场景预留）
  },

  refreshStats: async (id: ProjectId) => {
    try {
      await dbRefreshStats(id);
      // 回写列表内对应项目（取回最新 stats + updatedAt 未变）
      const { getProject: getDetail } = await import('@persistence');
      const fresh = await getDetail(id);
      if (fresh !== undefined) {
        set((s) => ({
          projects: s.projects.map((p) => (p.id === id ? fresh : p)),
        }));
      }
    } catch (error) {
      useUiStore.getState().toast(toAppError(error).message, 'error');
    }
  },
}));
