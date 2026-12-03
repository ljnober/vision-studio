/**
 * useProjectStore —— 项目 store（T12，签名以冻结契约 shared/contracts/stores.ts 的 ProjectStore 为准）。
 * 职责：项目列表、当前项目、CRUD、selectProject 联动（sourceStore/imageStore/pipelineStore/annotateStore）。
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
// projectStore → sourceStore 单向依赖（v1.3）；sourceStore 对本项目仅在 deleteSource 内
// 以动态 import 取 refreshStats，不构成静态初始化环。
import { useSourceStore } from '../images/useSourceStore';
import { useAnnotateStore } from '../annotate/useAnnotateStore';
// pipeline store 不反向依赖 project store（v1.1 起其项目归属由 loadForProject 显式传入），
// 故此处单向引用 projects → pipeline，无循环依赖。
import { usePipelineStore } from '../pipeline/usePipelineStore';
import type { Project, ProjectId } from '@shared/types';
import type { ProjectStore } from '@shared/contracts/stores';

/** 最近一次 init/load 的会话序号（StrictMode 双挂载/竞态丢弃过期结果）。 */
let initSeq = 0;

/**
 * useProjectStore —— 项目状态（全局单例 store）。
 * - init：App 挂载调用一次；载列表并恢复 settingsStore.lastProjectId 对应项目；
 * - selectProject：四 store 联动入口（source/image/pipeline/annotate）；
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
        useUiStore.getState().toast(MESSAGES.PROJECT_NAME_EMPTY, 'warning');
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
        // 清理五个功能 store 的项目上下文（v1.3：含图像源）
        useSourceStore.getState().clear();
        useImageStore.getState().clear();
        useAnnotateStore.getState().resetForProject(null);
        usePipelineStore.getState().clear();
        // clear() 保留画布归属（供「清空画布」后继续落库）；项目已删除，此处显式解绑
        usePipelineStore.setState({ projectId: null, runningImageId: null });
        useSettingsStore.getState().setLastProject(null);
      }
      useUiStore.getState().toast(MESSAGES.PROJECT_DELETED);
    } catch (error) {
      useUiStore.getState().toast(toAppError(error).message, 'error');
    }
  },

  selectProject: async (id: ProjectId) => {
    const listed = get().projects.find((p) => p.id === id);
    /**
     * 画布图结构取值：**IndexedDB 为权威源**。
     *
     * 画布编辑经 pipelineStore.persistGraph → saveGraph 直接落库，
     * 不回写内存中的 projects 列表，故列表内的 graph 可能是旧值；
     * 直接用列表值会把用户已保存的画布编辑覆盖掉。
     * 因此统一从 DB 取项目详情：
     * - 列表内 id → 用 detail.graph 覆盖列表内的旧 graph（DB 权威值）；
     * - 列表外 id → 用 detail.graph 并把 detail 插入列表头部（防御：恢复竞态）。
     */
    let project: Project | null = null;
    try {
      const { getProject } = await import('@persistence');
      const detail = await getProject(id);
      if (detail === undefined) {
        // 项目确实不存在
        if (listed === undefined) {
          useUiStore.getState().toast(MESSAGES.PROJECT_NOT_SELECTED, 'warning');
          return;
        }
        // 列表里有但 DB 读不到（异常数据）：以列表值为准继续，不阻断切换
        project = listed;
      } else {
        project = detail;
      }
    } catch (error) {
      if (listed === undefined) {
        // 列表外 id 且 DB 读失败：无法确认存在，直接报错
        useUiStore.getState().toast(toAppError(error).message, 'error');
        return;
      }
      // 列表内 id 且 DB 读失败：降级用列表值（可能是旧 graph），不阻断切换
      useUiStore.getState().toast(toAppError(error).message, 'error');
      project = listed;
    }
    const target = project;
    set((s) => ({
      projects: (listed === undefined
        ? [target, ...s.projects]
        : s.projects.map((p) => (p.id === id ? target : p))
      ).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)),
    }));
    set({ currentId: id });
    useSettingsStore.getState().setLastProject(id);
    // 画布联动（T13 接线；v1.1 修订）：
    // 顺序红线 —— loadForProject 必须晚于 setLastProject(id)。
    // v1.1 起 pipelineStore 不再读 settingsStore.lastProjectId 作为落库目标，
    // 归属项目由 loadForProject(graph, projectId) 显式写入 store.projectId；
    // 此处传入 id 保证「画布内容」与「落库目标」始终是同一个项目，杜绝跨项目串写。
    //
    // 放在图像载入（await）之前同步执行：避免「画布已切换、图像仍在异步载入」的窗口期，
    // 该窗口内用户若触发运行，随后到达的 loadForProject 会把运行态清掉。
    usePipelineStore.getState().loadForProject(target.graph, id);
    // v1.3 联动顺序：pipeline（同步）→ source（await）→ image（await）→ annotate。
    // 源先于图像载入：上传/UI 派生过滤拿到的当前源与图像列表属于同一项目。
    await useSourceStore.getState().loadForProject(id);
    await useImageStore.getState().loadForProject(id);
    useAnnotateStore.getState().resetForProject(id);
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
