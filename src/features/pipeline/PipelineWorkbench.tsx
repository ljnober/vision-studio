/**
 * PipelineWorkbench —— 节点式画布工作台顶层容器（T09 / T13 集成联调）。
 *
 * 布局：顶部 Toolbar ｜ 左侧 ToolPalette ｜ 中间 FlowCanvas ｜ 右侧 ParamPanel ｜ 底部结果预览条。
 *
 * 职责：
 * - 无项目 → EmptyState 引导（文案 MESSAGES.PROJECT_NOT_SELECTED）；
 * - 已选项目但画布为空 → 画布**内**浮层引导从左侧工具面板拖入工具块
 *   （画布层始终挂载，浮层 pointer-events: none，不阻断工具块拖入落点）；
 * - 承载 PreviewDialog：底部预览条点击缩略图 / 「预览选中节点」按钮 / 画布层派发的
 *   `vs:pipeline:preview` 自定义事件（detail: { nodeId }）三条入口均可放大预览。
 * - 承载子图重命名 Dialog（v1.5.1）：画布层锚点卡片派发的
 *   `vs:pipeline:subgraph-rename` 自定义事件（detail: { nodeId }）打开，
 *   确定后调用 store 的 renameSubgraph（空名安全忽略）并 toast。
 *
 * v1.1 载入入口收敛（QA 架构性问题 #2）：
 * 原先本组件有一个「项目上下文变化即 loadForProject」的兜底 effect，与
 * `useProjectStore.selectProject` 里的载入调用形成**两个入口**，两者在切项目
 * 瞬间存在竞态（lastProjectId 已切到 B、载入尚未执行 → 画布编辑串写到 B）。
 * 现已删除该兜底 effect，**唯一入口**为 `useProjectStore.selectProject`：
 * - SPA 直达 #/pipeline 且有上次项目 → `useProjectStore.init()` → selectProject(lastId) ✅
 * - 新建项目 → createProject → selectProject ✅
 * - 项目页/顶栏切换项目 → selectProject ✅
 * - 删除当前项目 → deleteProject 显式 `pipelineStore.clear()` ✅（本组件不再兜底）
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Box,
  Button,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Paper,
  Stack,
  Tab,
  Tabs,
  TextField,
  Typography,
} from '@mui/material';
import AccountTreeOutlined from '@mui/icons-material/AccountTreeOutlined';
import CreateNewFolderOutlined from '@mui/icons-material/CreateNewFolderOutlined';
import VisibilityOutlined from '@mui/icons-material/VisibilityOutlined';
import { useShallow } from 'zustand/react/shallow';
import { MESSAGES } from '@shared/constants/messages';
import { useTranslation } from '@shared/i18n';
import EmptyState from '@shared/components/EmptyState';
import type { NodeId } from '@shared/types';
import {
  createSubgraph,
  enterSubgraph,
  exitSubgraph,
  renameSubgraph,
  selectVisibleNodes,
  usePipelineStore,
} from './usePipelineStore';
import { nodeTitle } from './nodeTitle';
import { useProjectStore } from '../projects/useProjectStore';
import { useImageStore } from '../images/useImageStore';
import { useSourceStore } from '../images/useSourceStore';
import { useUiStore } from '@shared/stores/uiStore';
import Toolbar from './Toolbar';
import ParamPanel from './ParamPanel';
import PreviewDialog from './PreviewDialog';
import ToolPalette from './ToolPalette';
import FlowCanvas from './FlowCanvas';
import { useBatchRunController } from './useBatchRunController';
import BatchRunBar from './BatchRunBar';
import ImageGalleryStrip from './ImageGalleryStrip';

/** 画布层派发预览请求的自定义事件名（点击节点卡片放大预览）。 */
const PREVIEW_EVENT = 'vs:pipeline:preview';

/** 【v1.5.1】画布层派发子图重命名请求的自定义事件名（锚点卡片重命名按钮）。 */
const SUBGRAPH_RENAME_EVENT = 'vs:pipeline:subgraph-rename';

/** 预览请求事件 detail 结构（重命名请求 detail 同构，共用 isNodeDetailEvent 判定）。 */
interface PreviewEventDetail {
  nodeId: NodeId;
}

/**
 * 判断事件是否为预览请求（跨层通信的鸭子类型判定）。
 * 预览与重命名请求的 detail 均为 { nodeId }，共用同一判定。
 */
function isNodeDetailEvent(event: Event): event is CustomEvent<PreviewEventDetail> {
  const detail = (event as CustomEvent<PreviewEventDetail>).detail;
  return (
    typeof detail === 'object' &&
    detail !== null &&
    typeof (detail as PreviewEventDetail).nodeId === 'string'
  );
}

/**
 * PipelineWorkbench：画布工作台整体。
 * 状态读写一律经 usePipelineStore / useProjectStore，组件零 IndexedDB 直触。
 * v1.5：顶部 Tab 条承载「主图 + 子图」分层编辑，每个子图独占一个 Tab 页。
 */
export default function PipelineWorkbench(): JSX.Element {
  const currentId = useProjectStore((s) => s.currentId);
  const { nodes, selectedNodeId, states, subgraphs, activeSubgraphId } = usePipelineStore(
    useShallow((s) => ({
      nodes: s.nodes,
      selectedNodeId: s.selectedNodeId,
      states: s.states,
      subgraphs: s.subgraphs,
      activeSubgraphId: s.activeSubgraphId,
    })),
  );
  // v1.5：当前编辑层的可见节点（预览条/空态判定口径与画布一致）。
  // selectVisibleNodes 只依赖 nodes 与 activeSubgraphId 两个切片，此处显式传入。
  const layerNodes = useMemo(
    () => selectVisibleNodes({ nodes, activeSubgraphId }),
    [nodes, activeSubgraphId],
  );
  // gallery 列表口径：显式运行源 > sourceStore 当前源 > 不过滤（与 RunInputSelector 一致）
  const imageList = useImageStore((s) => s.images);
  const pipelineInputSourceId = usePipelineStore((s) => s.inputSourceId);
  const sourceCurrentSourceId = useSourceStore((s) => s.currentSourceId);
  const toast = useUiStore((s) => s.toast);
  // 订阅 locale：nodeTitle 经 tools 字典解析，语言切换时预览条 alt 同步刷新
  const { t } = useTranslation();

  const [previewNodeId, setPreviewNodeId] = useState<NodeId | null>(null);

  /** 【v1.5.1】重命名 Dialog 的目标锚点 id；null = 关闭。 */
  const [renameTargetId, setRenameTargetId] = useState<NodeId | null>(null);
  /** 【v1.5.1】重命名输入草稿（响应式订阅元数据标题，重命名后文本同步刷新）。 */
  const [renameDraft, setRenameDraft] = useState('');
  // 响应式订阅目标锚点的元数据标题：外部改名（如他处重命名）时 Dialog 文本同步
  const renameTargetTitle = usePipelineStore((s) =>
    renameTargetId === null ? undefined : s.subgraphs.find((meta) => meta.id === renameTargetId)?.title,
  );
  useEffect(() => {
    if (renameTargetId !== null) {
      setRenameDraft(renameTargetTitle ?? '');
    }
  }, [renameTargetId, renameTargetTitle]);

  // 批量运行 driver：控制条与 gallery 的共享动作入口（状态经 useBatchRunStore 解耦）
  const batchRun = useBatchRunController();

  /** 底部预览条条目：有预览图的节点（按当前层节点顺序）。 */
  const previewStrip = useMemo(() => {
    const items: { nodeId: NodeId; title: string; previewUrl: string }[] = [];
    for (const node of layerNodes) {
      const state = states[node.id];
      if (state?.previewUrl !== undefined && state.previewUrl.length > 0) {
        items.push({ nodeId: node.id, title: nodeTitle(node), previewUrl: state.previewUrl });
      }
    }
    return items;
    // 语言切换 → 本组件整体重渲染（上方 useTranslation 订阅），nodeTitle 按新语言解析
  }, [layerNodes, states]);

  /** 【v1.5】新建子图：默认标题「子图 N」，锚点落在画布内固定阶梯位置。 */
  const handleCreateSubgraph = (): void => {
    const index = subgraphs.length + 1;
    const anchor = createSubgraph(t('pipeline.subgraph.defaultTitle', { index }), {
      x: 96 + (index % 5) * 48,
      y: 96 + Math.floor(index / 5) * 48,
    });
    enterSubgraph(anchor.id);
    toast(t('pipeline.subgraph.created', { title: anchor.title ?? '' }), 'success');
  };

  /** 【v1.5.1】重命名确定：store 落库（空名/纯空格安全忽略）→ toast → 关闭。 */
  const handleRenameConfirm = useCallback((): void => {
    if (renameTargetId === null) {
      return;
    }
    const previousTitle = renameTargetTitle ?? '';
    renameSubgraph(renameTargetId, renameDraft);
    const nextTitle = usePipelineStore
      .getState()
      .subgraphs.find((meta) => meta.id === renameTargetId)?.title;
    if (nextTitle !== undefined && nextTitle !== previousTitle) {
      toast(t('pipeline.subgraph.renamed'), 'success');
    }
    setRenameTargetId(null);
  }, [renameDraft, renameTargetId, renameTargetTitle, t, toast]);

  /** 【v1.5.1】重命名取消：放弃草稿并关闭（不落库）。 */
  const handleRenameCancel = useCallback((): void => {
    setRenameTargetId(null);
  }, []);

  /** 订阅画布层的预览请求事件。 */
  useEffect(() => {
    const handler = (event: Event): void => {
      if (isNodeDetailEvent(event)) {
        setPreviewNodeId(event.detail.nodeId);
      }
    };
    window.addEventListener(PREVIEW_EVENT, handler);
    return () => {
      window.removeEventListener(PREVIEW_EVENT, handler);
    };
  }, []);

  /** 【v1.5.1】订阅画布层的子图重命名请求事件（锚点卡片按钮派发）。 */
  useEffect(() => {
    const handler = (event: Event): void => {
      if (isNodeDetailEvent(event)) {
        setRenameTargetId(event.detail.nodeId);
      }
    };
    window.addEventListener(SUBGRAPH_RENAME_EVENT, handler);
    return () => {
      window.removeEventListener(SUBGRAPH_RENAME_EVENT, handler);
    };
  }, []);

  /**
   * gallery 列表总数（BatchRunBar 进度分母与空态判定的口径）：
   * 与 ImageGalleryStrip 内部一致的源过滤（显式源 > sourceStore 当前源 > 不过滤）。
   */
  const batchRunList = useMemo(() => {
    const effectiveSourceId = pipelineInputSourceId ?? sourceCurrentSourceId;
    return effectiveSourceId === null ? imageList : imageList.filter((img) => img.sourceId === effectiveSourceId);
  }, [imageList, pipelineInputSourceId, sourceCurrentSourceId]);

  /* —— 无项目：引导创建/选择项目 —— */
  if (currentId === null) {
    return (
      <Box sx={{ height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
        <EmptyState
          icon={AccountTreeOutlined}
          title={MESSAGES.PROJECT_NOT_SELECTED}
          description={MESSAGES.PIPELINE_SELECT_PROJECT_HINT}
        />
      </Box>
    );
  }

  return (
    <Box sx={{ height: '100%', display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
      <Toolbar />

      {/* v1.5 子图 Tab 条：主图 + 每个子图一页；子图页可关闭（返回主图） */}
      <Box
        sx={{
          borderBottom: 1,
          borderColor: 'divider',
          bgcolor: 'background.paper',
          flexShrink: 0,
          display: 'flex',
          alignItems: 'center',
          px: 1,
          minHeight: 40,
        }}
      >
        <Tabs
          value={activeSubgraphId ?? '__main__'}
          onChange={(_, value: string) => {
            if (value === '__main__') {
              exitSubgraph();
            } else {
              enterSubgraph(value);
            }
          }}
          sx={{ minHeight: 36, flex: 1, minWidth: 0 }}
          variant="scrollable"
          scrollButtons="auto"
        >
          <Tab
            sx={{ minHeight: 36, py: 0.5 }}
            icon={<AccountTreeOutlined sx={{ fontSize: 16 }} />}
            iconPosition="start"
            value="__main__"
            label={t('pipeline.subgraph.mainTab')}
          />
          {subgraphs.map((meta) => (
            <Tab key={meta.id} sx={{ minHeight: 36, py: 0.5 }} value={meta.id} label={meta.title} />
          ))}
          {activeSubgraphId !== null && (
            <Chip
              size="small"
              variant="outlined"
              onDelete={() => exitSubgraph()}
              onMouseDown={(event) => event.stopPropagation()}
              label={t('pipeline.subgraph.editing')}
              sx={{ ml: 1 }}
            />
          )}
        </Tabs>
        <Button
          size="small"
          variant="outlined"
          startIcon={<CreateNewFolderOutlined />}
          onClick={handleCreateSubgraph}
          data-testid="create-subgraph"
        >
          {t('pipeline.subgraph.create')}
        </Button>
      </Box>

      <Box sx={{ flex: 1, display: 'flex', minHeight: 0 }}>
        <ToolPalette />

        <Box sx={{ flex: 1, minWidth: 0, position: 'relative' }}>
          {/* 画布层始终挂载：保证工具块拖入的落点（onDrop）可用 */}
          <FlowCanvas />
          {/* 空态以画布内浮层呈现：pointerEvents:none，不阻断画布拖放与平移缩放 */}
          {layerNodes.length === 0 && (
            <Box
              sx={{
                position: 'absolute',
                inset: 0,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                pointerEvents: 'none',
              }}
            >
              <Paper
                variant="outlined"
                sx={{
                  p: 2.5,
                  maxWidth: 400,
                  bgcolor: 'var(--vs-bg-paper)',
                  textAlign: 'center',
                }}
              >
                <EmptyState
                  icon={AccountTreeOutlined}
                  title={
                    activeSubgraphId === null
                      ? MESSAGES.GRAPH_EMPTY_TITLE
                      : t('pipeline.subgraph.layerEmptyTitle')
                  }
                  description={
                    activeSubgraphId === null
                      ? MESSAGES.GRAPH_EMPTY_DESCRIPTION
                      : t('pipeline.subgraph.layerEmptyDescription')
                  }
                />
              </Paper>
            </Box>
          )}

          {/* 预览入口（画布层点击节点卡片亦可触发同一预览） */}
          <Stack
            direction="row"
            justifyContent="flex-end"
            sx={{ position: 'absolute', right: 12, bottom: 12, zIndex: 5 }}
          >
            <Button
              size="small"
              variant="outlined"
              startIcon={<VisibilityOutlined />}
              disabled={selectedNodeId === null}
              onClick={() => setPreviewNodeId(selectedNodeId)}
            >
              {MESSAGES.GRAPH_PREVIEW_SELECTED}
            </Button>
          </Stack>
        </Box>

        <ParamPanel />
      </Box>

      {/* 节点结果预览条：点击任一节点的预览缩略图即可放大查看（PreviewDialog） */}
      {previewStrip.length > 0 && (
        <Box
          sx={{
            borderTop: 1,
            borderColor: 'divider',
            bgcolor: 'background.paper',
            px: 1.5,
            py: 1,
            flexShrink: 0,
            maxHeight: 132,
            overflowX: 'auto',
            overflowY: 'hidden',
          }}
        >
          <Stack direction="row" spacing={1} alignItems="center">
            <Typography variant="caption" color="text.secondary" sx={{ flexShrink: 0 }}>
              {MESSAGES.GRAPH_RESULT_STRIP}
            </Typography>
            {previewStrip.map((item) => (
              <Box
                key={item.nodeId}
                component="button"
                type="button"
                onClick={() => setPreviewNodeId(item.nodeId)}
                sx={{
                  p: 0,
                  border: '1px solid',
                  borderColor: item.nodeId === selectedNodeId ? 'primary.main' : 'divider',
                  borderRadius: 1,
                  overflow: 'hidden',
                  cursor: 'pointer',
                  bgcolor: 'transparent',
                  lineHeight: 0,
                }}
              >
                <Box
                  component="img"
                  src={item.previewUrl}
                  alt={item.title}
                  sx={{ display: 'block', height: 88, width: 'auto', maxWidth: 160 }}
                />
              </Box>
            ))}
          </Stack>
        </Box>
      )}

      <PreviewDialog nodeId={previewNodeId} onClose={() => setPreviewNodeId(null)} />

      {/* 【v1.5.1】子图重命名 Dialog：预填元数据标题，确定调 renameSubgraph（空名安全忽略） */}
      <Dialog
        open={renameTargetId !== null}
        onClose={handleRenameCancel}
        maxWidth="xs"
        fullWidth
        data-testid="subgraph-rename-dialog"
      >
        <DialogTitle>{t('pipeline.subgraph.rename')}</DialogTitle>
        <DialogContent>
          <TextField
            autoFocus
            fullWidth
            margin="dense"
            label={t('pipeline.subgraph.renamePromptLabel')}
            value={renameDraft}
            onChange={(event) => setRenameDraft(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                handleRenameConfirm();
              }
            }}
          />
        </DialogContent>
        <DialogActions>
          <Button onClick={handleRenameCancel}>{t('common.cancel')}</Button>
          <Button variant="contained" onClick={handleRenameConfirm}>
            {t('common.confirm')}
          </Button>
        </DialogActions>
      </Dialog>

      {/* 播放器式批量运行：控制条在上、图像 gallery 在下（页面最底部） */}
      <BatchRunBar actions={batchRun} total={batchRunList.length} />
      <ImageGalleryStrip actions={batchRun} />
    </Box>
  );
}
