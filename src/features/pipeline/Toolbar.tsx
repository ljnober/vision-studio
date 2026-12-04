/**
 * Toolbar —— 画布顶部工具栏（T09 面板层；v1.2 i18n）。
 *
 * 职责：驱动引擎执行与取消。
 * - 运行整线：`getEngineClient().runPipeline(graph, imageId, onNodeState)`；
 * - 运行选中节点：`getEngineClient().runNode(graph, nodeId, imageId, { onNodeState })`；
 * - 取消：`getEngineClient().cancel()`（引擎单飞行；cancel 后当前节点标 cancelled）；
 * - 清空画布：经 uiStore.confirm 二次确认后调 store.clear()。
 *
 * 状态回写：onNodeState 逐节点写 `store.setNodeState(nodeId, state)`；
 * 运行期间 `store.setRunning(true)`，结束（成功/失败/取消）一律置回 false。
 * graph 由 store 的 nodes/edges 组装；输入图像三级优先：
 * pipelineStore.inputImageId（校验在 images 内且 sourceId 与 inputSourceId 匹配）
 * > imageStore.selectedId（兼容 UC-04/UC-07/full-workflow 的隐式路径）
 * > toast(pipeline.needImage) 并中止。
 * 顶部左侧 RunInputSelector 显式选择运行输入；setRunningImageId 始终与引擎实参一致。
 *
 * 状态标签统一走 pipeline.state.*（与 NodeCard/PreviewDialog 共用同一组 key，消除重复）。
 * 浮层样式按 01 §6.2 要点 7：radius md(8)、高 40、图标按钮 32px、shadow-2。
 */
import { useCallback, useRef, useState } from 'react';
import { Box, Button, Chip, Stack, Tooltip, Typography } from '@mui/material';
import PlayArrowOutlined from '@mui/icons-material/PlayArrowOutlined';
import PlayCircleOutlined from '@mui/icons-material/PlayCircleOutlined';
import StopOutlined from '@mui/icons-material/StopOutlined';
import DeleteSweepOutlined from '@mui/icons-material/DeleteSweepOutlined';
import { useShallow } from 'zustand/react/shallow';
import { getEngineClient } from '@engine/EngineClient';
import { toAppError } from '@shared/errors';
import { MESSAGES } from '@shared/constants/messages';
import { useUiStore } from '@shared/stores/uiStore';
import { useTranslation } from '@shared/i18n';
import type { MessageKey } from '@shared/i18n';
import type { NodeId, NodeRunState, NodeRunStatus, PipelineGraph } from '@shared/types';
import { usePipelineStore, isStaleNodeResult, snapshotNodeGenerations } from './usePipelineStore';
import { flattenGraph } from './subgraph';
import { nodeTitle } from './nodeTitle';
import RunInputSelector from './RunInputSelector';
import { useImageStore } from '../images/useImageStore';

/** 节点状态 → 字典 key 映射（三处组件共用，消除重复映射）。 */
const STATUS_KEY: Record<NodeRunStatus, MessageKey> = {
  idle: 'pipeline.state.idle',
  running: 'pipeline.state.running',
  ok: 'pipeline.state.ok',
  error: 'pipeline.state.error',
  cancelled: 'pipeline.state.cancelled',
};

/**
 * 由 store 的 nodes/edges 组装引擎可消费的图结构。
 * v1.5：子图锚点在组装时展平为内部节点（引擎只认平铺的工具块图）。
 */
function buildGraph(nodes: PipelineGraph['nodes'], edges: PipelineGraph['edges']): PipelineGraph {
  return flattenGraph({ nodes, edges });
}

/**
 * Toolbar：纯受控展示 + 事件派发；所有状态读写经 pipelineStore / imageStore / uiStore。
 */
export default function Toolbar(): JSX.Element {
  const { nodes, edges, selectedNodeId, running, states } = usePipelineStore(
    useShallow((s) => ({
      nodes: s.nodes,
      edges: s.edges,
      selectedNodeId: s.selectedNodeId,
      running: s.running,
      states: s.states,
    })),
  );
  const setNodeState = usePipelineStore((s) => s.setNodeState);
  const setRunning = usePipelineStore((s) => s.setRunning);
  const setRunningImageId = usePipelineStore((s) => s.setRunningImageId);
  const clear = usePipelineStore((s) => s.clear);
  const selectedImageId = useImageStore((s) => s.selectedId);
  const images = useImageStore((s) => s.images);
  const inputSourceId = usePipelineStore((s) => s.inputSourceId);
  const inputImageId = usePipelineStore((s) => s.inputImageId);
  const toast = useUiStore((s) => s.toast);
  const confirm = useUiStore((s) => s.confirm);
  const { t } = useTranslation();

  /** 本地忙碌态（避免 store.running 写入前按钮短暂可重复点击）。 */
  const [busy, setBusy] = useState(false);
  /** 用户是否已发出取消指令（用于抑制重复的取消提示）。 */
  const cancelRequestedRef = useRef(false);

  const isRunning = running || busy;

  /** 当前选中节点的显示名（用户别名 > tools 字典/注册表标题）。 */
  const selectedTitle = ((): string => {
    if (selectedNodeId === null) {
      return '';
    }
    const node = nodes.find((n) => n.id === selectedNodeId);
    return node === undefined ? '' : nodeTitle(node);
  })();

  /**
   * 节点状态回调：逐节点点亮。
   *
   * R-10：丢弃「基于旧参数/旧模型」的过期结果。
   * 回调到达时若该节点的代次已因参数/模型变更而自增，说明当前结果对应的是变更前的参数，
   * 写入会把已失效的结果又标成 ok（并显示旧预览）—— 与「结果失效」语义矛盾，故直接丢弃。
   *
   * @param snapshot 本次运行开始时的代次快照（见 snapshotNodeGenerations）
   */
  const handleNodeState = useCallback(
    (nodeId: NodeId, state: NodeRunState, snapshot: Map<NodeId, number>): void => {
      if (isStaleNodeResult(snapshot, nodeId)) {
        return; // 过期结果：丢弃，不回写 store
      }
      setNodeState(nodeId, state);
    },
    [setNodeState],
  );

  /**
   * 取输入图像 id；三级优先：显式 inputImageId > imageStore.selectedId > 提示并中止。
   *
   * R-07 跨项目取图防护：任何来源的图必须存在于**当前项目**的 images 中；
   * 显式图还须与 inputSourceId 的 sourceId 匹配（防选源后残留旧图）。
   * selectedId 回退是 UC-04 / UC-07 / full-workflow 的生命线，严禁移除。
   */
  const requireImageId = (): string | null => {
    if (inputImageId !== null) {
      const explicit = images.find((img) => img.id === inputImageId);
      if (explicit !== undefined && (inputSourceId === null || explicit.sourceId === inputSourceId)) {
        return inputImageId;
      }
      // 显式图失效（被删 / 跨源残留）：按契约回退到 selectedId
    }
    if (selectedImageId !== null && images.some((img) => img.id === selectedImageId)) {
      return selectedImageId;
    }
    toast(MESSAGES.PIPELINE_NEED_IMAGE, 'warning');
    return null;
  };

  /** 运行整条流水线。 */
  const handleRunPipeline = async (): Promise<void> => {
    const graph = buildGraph(nodes, edges);
    // v1.5：以展平后的节点数为准（仅空锚点子图时同样给出「画布为空」提示）
    if (graph.nodes.length === 0) {
      toast(MESSAGES.PIPELINE_EMPTY_CANVAS, 'warning');
      return;
    }
    const imageId = requireImageId();
    if (imageId === null) {
      return;
    }
    cancelRequestedRef.current = false;
    setBusy(true);
    setRunning(true);
    // 显式登记本次运行的输入图像 id（R-03 overlay 坐标参考系）：
    // 与引擎实际使用的 imageId 严格一致 —— 不依赖 setRunning(true) 内部读取
    // imageStore.selectedId，避免「两者不一致时参考系取错图」。
    setRunningImageId(imageId);
    toast(MESSAGES.PIPELINE_RUNNING, 'info');
    // R-10：运行开始时快照各节点代次；回调到达时比对，丢弃基于旧参数的结果
    const generationSnapshot = snapshotNodeGenerations(nodes);
    try {
      const report = await getEngineClient().runPipeline(graph, imageId, (nodeId, state) => {
        handleNodeState(nodeId, state, generationSnapshot);
      });
      // 以引擎报告为准（避免闭包内 states 快照过期）
      const statuses = report.order.map((id) => report.results[id]?.status ?? 'idle');
      if (statuses.includes('cancelled')) {
        // 取消提示已由「取消」按钮发出，此处不重复
        if (!cancelRequestedRef.current) {
          toast(MESSAGES.PIPELINE_CANCELLED, 'info');
        }
      } else if (statuses.includes('error')) {
        toast(MESSAGES.PIPELINE_INTERRUPTED, 'warning');
      } else {
        toast(MESSAGES.PIPELINE_DONE, 'success');
      }
    } catch (error) {
      const appError = toAppError(error);
      if (appError.code === 'CANCELLED') {
        if (!cancelRequestedRef.current) {
          toast(MESSAGES.PIPELINE_CANCELLED, 'info');
        }
      } else {
        toast(appError.message, 'error');
      }
    } finally {
      setBusy(false);
      setRunning(false);
    }
  };

  /** 运行选中节点（沿上游链重跑）。 */
  const handleRunNode = async (): Promise<void> => {
    if (selectedNodeId === null) {
      return;
    }
    const imageId = requireImageId();
    if (imageId === null) {
      return;
    }
    const graph = buildGraph(nodes, edges);
    cancelRequestedRef.current = false;
    setBusy(true);
    setRunning(true);
    // 显式登记本次运行的输入图像 id（R-03 overlay 坐标参考系），与引擎实参一致
    setRunningImageId(imageId);
    toast(MESSAGES.GRAPH_NODE_RUNNING(selectedTitle || t('pipeline.state.idle')), 'info');
    // R-10：运行开始时快照各节点代次；回调到达时比对，丢弃基于旧参数的结果
    const generationSnapshot = snapshotNodeGenerations(nodes);
    try {
      await getEngineClient().runNode(graph, selectedNodeId, imageId, {
        onNodeState: (nodeId, state) => {
          handleNodeState(nodeId, state, generationSnapshot);
        },
      });
      toast(MESSAGES.GRAPH_NODE_DONE(selectedTitle), 'success');
    } catch (error) {
      const appError = toAppError(error);
      if (appError.code === 'CANCELLED') {
        if (!cancelRequestedRef.current) {
          toast(MESSAGES.PIPELINE_CANCELLED, 'info');
        }
      } else {
        toast(appError.message, 'error');
      }
    } finally {
      setBusy(false);
      setRunning(false);
    }
  };

  /** 取消当前运行（引擎单飞行；当前节点将被标记为 cancelled）。 */
  const handleCancel = (): void => {
    cancelRequestedRef.current = true;
    getEngineClient().cancel();
    toast(MESSAGES.PIPELINE_CANCELLED, 'info');
  };

  /** 清空画布（二次确认后清空节点与边）。 */
  const handleClear = async (): Promise<void> => {
    const ok = await confirm({
      title: MESSAGES.GRAPH_CLEAR_CONFIRM_TITLE,
      content: MESSAGES.GRAPH_CLEAR_CONFIRM_CONTENT,
      confirmText: MESSAGES.GRAPH_CLEAR_CONFIRM_BUTTON,
      destructive: true,
    });
    if (!ok) {
      return;
    }
    clear();
    toast(MESSAGES.GRAPH_CLEARED, 'success');
  };

  /** 统计已完成节点数（供状态摘要展示）。 */
  const doneCount = Object.values(states).filter((st) => st.status === 'ok').length;

  return (
    <Box
      sx={{
        px: 1.5,
        py: 1,
        borderBottom: 1,
        borderColor: 'divider',
        display: 'flex',
        alignItems: 'center',
        gap: 1,
        flexShrink: 0,
        bgcolor: 'background.paper',
      }}
    >
      <Stack
        direction="row"
        spacing={1}
        alignItems="center"
        sx={{ flexWrap: 'wrap', rowGap: 0.5, minWidth: 0 }}
      >
        {/* 显式运行输入（源 ▾ / 图 ▾），位于工具栏最左侧 */}
        <RunInputSelector />
        <Stack direction="row" spacing={1} alignItems="center">
          <Button
            variant="contained"
            size="small"
            startIcon={<PlayArrowOutlined />}
            // R-09：空画布时保持可点，由 handleRunPipeline 给出 PIPELINE_EMPTY_CANVAS 提示。
            // 若在此处 disabled，PRD 要求的「空画布运行给出明确提示」将永远不可达、文案成为死代码。
            disabled={isRunning}
            onClick={() => void handleRunPipeline()}
          >
            {t('pipeline.runAll')}
          </Button>
          <Tooltip
            title={
              selectedTitle === ''
                ? MESSAGES.GRAPH_SELECT_NODE_HINT
                : t('pipeline.runNodeTooltip', { title: selectedTitle })
            }
          >
            <span>
              <Button
                variant="outlined"
                size="small"
                startIcon={<PlayCircleOutlined />}
                disabled={isRunning || selectedNodeId === null}
                onClick={() => void handleRunNode()}
              >
                {t('pipeline.runNode')}
              </Button>
            </span>
          </Tooltip>
          <Button
            variant="outlined"
            color="error"
            size="small"
            startIcon={<StopOutlined />}
            disabled={!isRunning}
            onClick={handleCancel}
          >
            {t('common.cancel')}
          </Button>
          <Button
            variant="text"
            color="inherit"
            size="small"
            startIcon={<DeleteSweepOutlined />}
            disabled={isRunning || nodes.length === 0}
            onClick={() => void handleClear()}
          >
            {t('pipeline.clearCanvas')}
          </Button>
        </Stack>
      </Stack>

      <Box sx={{ flex: 1 }} />

      {/* 运行摘要 */}
      <Stack direction="row" spacing={1} alignItems="center">
        <Typography variant="caption" color="text.secondary">
          {t('common.nodesCount', { count: nodes.length })}
        </Typography>
        {doneCount > 0 && (
          <Chip size="small" color="success" variant="outlined" label={t('common.doneCount', { count: doneCount })} />
        )}
        {isRunning && (
          <Chip size="small" color="warning" variant="outlined" label={MESSAGES.PIPELINE_RUNNING} />
        )}
        {selectedNodeId !== null && states[selectedNodeId] !== undefined && (
          <Chip
            size="small"
            variant="outlined"
            label={t(STATUS_KEY[states[selectedNodeId].status])}
          />
        )}
      </Stack>
    </Box>
  );
}
