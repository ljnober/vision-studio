/**
 * NodeCard —— React Flow 自定义节点组件（T09 画布层；v1.2 双主题 + i18n）。
 *
 * 职责：渲染单个工具块节点的「标题 / 运行状态 / 耗时 / 错误摘要 / 输入输出端口」。
 * - 标题：nodeTitle(node)（用户别名 > tools 字典/注册表标题 > 兜底，与面板层同一口径）；
 * - 状态徽标：idle/running/ok/error/cancelled → pipeline.state.*（语言切换即时刷新）；
 * - 端口：输入 'in'（普通节点唯一输入）；templateMatch 额外输入 'tmpl'（模板图）；
 *   输出固定 'out'（契约常量 OUTPUT_PORT_ID）；
 * - 选中态：React Flow 通过 NodeProps.selected 传入，本组件据此高亮边框。
 * - 预览入口：点击卡片上的预览缩略图 → 派发 `vs:pipeline:preview` 自定义事件，
 *   由 PipelineWorkbench 监听并打开 PreviewDialog（跨层通信，不直接引用面板层组件）。
 *
 * 双主题化（01 §3.5 迁移清单 + §6.2 要点 3）：
 * - 选中 boxShadow → var(--vs-node-ring) + token 阴影；标题条 → --vs-bg-selected/--vs-node-titlebar；
 * - 边框 → --vs-node-border(-selected)；卡片底 → --vs-node-bg。
 *
 * 红线：本组件不 import 任何 OpenCV / 引擎 / 执行器实现，
 * 只读取注册表元信息（@domain/tools 的 getTool）与 store 下发的运行态快照。
 */
import { memo, useCallback } from 'react';
import { Box, Chip, Tooltip, Typography } from '@mui/material';
import { Handle, Position } from 'reactflow';
import type { NodeProps } from 'reactflow';
import { getTool } from '@domain/tools';
import { OUTPUT_PORT_ID, TEMPLATE_MATCH_TMPL_PORT } from '@shared/constants';
import { formatDuration } from '@shared/utils/format';
import { useTranslation, useToolText } from '@shared/i18n';
import type { NodeId, NodeRunState, NodeRunStatus, PipelineNode } from '@shared/types';
import type { ToolMeta } from '@shared/contracts/executor';
import { nodeTitle } from './nodeTitle';

/** 节点卡片宽度（px），与端口标签排版对齐。 */
const CARD_WIDTH = 208;

/**
 * 端口相对卡片顶部的固定像素偏移：卡片高度会随错误摘要/预览缩略图变化，
 * 用百分比定位会让 Handle 与标签一起漂移，与 React Flow 连线锚点脱节。
 * Handle 与标签共用同一常量，保证视觉位置与连线锚点始终一致。
 */
const PORT_MAIN_TOP = 76;
const PORT_TMPL_TOP = 112;

/** 普通节点输入端口 id（契约：普通节点入端口固定 'in'）。 */
const INPUT_PORT_ID = 'in';

/** 画布层派发预览请求的自定义事件名（与 PipelineWorkbench 监听保持一致）。 */
export const PREVIEW_EVENT = 'vs:pipeline:preview';

/** 预览请求事件 detail 结构。 */
interface PreviewEventDetail {
  nodeId: NodeId;
}

/** 节点运行状态 → 徽标色（文案统一走 pipeline.state.* 字典）。 */
const STATUS_COLOR: Record<
  NodeRunStatus,
  'default' | 'info' | 'success' | 'warning' | 'error'
> = {
  idle: 'default',
  running: 'info',
  ok: 'success',
  error: 'error',
  cancelled: 'warning',
};

/** NodeCard 的 data 载荷（由 FlowCanvas 从 store 派生）。 */
export interface NodeCardData {
  /** 领域节点（位置/参数/模型等）。 */
  node: PipelineNode;
  /** 运行态快照；缺省视为 idle（尚未运行）。 */
  runState?: NodeRunState;
}

/** 兜底元信息（工具块未注册时的最小可展示内容）。 */
const FALLBACK_META: ToolMeta = {
  kind: 'threshold',
  title: '',
  category: 'traditional',
  description: '',
};

/** 安全读取工具块元信息（未注册时降级，不抛错）。 */
function readMeta(node: PipelineNode): ToolMeta {
  try {
    return getTool(node.kind).meta;
  } catch {
    return { ...FALLBACK_META, kind: node.kind };
  }
}

/** 端口标签排版（左侧输入 / 右侧输出）。 */
const portLabelSx = {
  position: 'absolute',
  fontSize: 10,
  lineHeight: 1,
  color: 'text.secondary',
  pointerEvents: 'none',
  userSelect: 'none',
} as const;

/**
 * NodeCard：React Flow 自定义节点。
 * @param data 领域节点 + 运行态快照
 * @param selected React Flow 选中态（点击节点后为 true）
 */
function NodeCardComponent({ data, selected }: NodeProps<NodeCardData>): JSX.Element {
  const { node, runState } = data;
  const meta = readMeta(node);
  const status: NodeRunStatus = runState?.status ?? 'idle';
  const isTemplate = node.kind === 'templateMatch';
  const previewUrl = runState?.previewUrl;
  const { t } = useTranslation();
  const toolText = useToolText();

  // 标题口径：用户别名 > tools 字典/注册表标题 > 兜底「未知工具块」
  const registryTitle =
    meta.title.length > 0
      ? toolText(node.kind, 'name', meta.title)
      : t('common.unknownTool');
  const title = nodeTitle(node, registryTitle);

  /** 派发预览请求事件（由 PipelineWorkbench 打开 PreviewDialog）。 */
  const handlePreview = useCallback(
    (event: React.MouseEvent): void => {
      event.stopPropagation();
      const detail: PreviewEventDetail = { nodeId: node.id };
      window.dispatchEvent(new CustomEvent<PreviewEventDetail>(PREVIEW_EVENT, { detail }));
    },
    [node.id],
  );

  return (
    <Box
      sx={{
        width: CARD_WIDTH,
        // 空闲卡片实测约 72px：给最深的模板端口 top=112 留 20px 余量，避免被 overflow:hidden 裁切
        minHeight: 132,
        position: 'relative',
        bgcolor: 'var(--vs-node-bg)',
        border: 1,
        borderColor: selected ? 'var(--vs-node-border-selected)' : 'var(--vs-node-border)',
        borderRadius: 1.5,
        /* 选中外圈 ring + token 阴影（01 §6.2 要点 3）；拖拽中加 shadow-2 增强抓取感 */
        boxShadow: selected
          ? '0 0 0 2px var(--vs-node-ring), var(--vs-shadow-1)'
          : 'var(--vs-shadow-1)',
        overflow: 'hidden',
        cursor: 'pointer',
        transition: 'border-color 120ms ease, box-shadow 120ms ease',
        '&.react-flow__node.dragging': { boxShadow: 'var(--vs-shadow-2)' },
      }}
    >
      {/* 标题条（选中 → 主色 a08；未选中 → node-titlebar token） */}
      <Box
        sx={{
          px: 1.25,
          py: 0.75,
          bgcolor: selected ? 'var(--vs-bg-selected)' : 'var(--vs-node-titlebar)',
          borderBottom: 1,
          borderColor: 'var(--vs-divider)',
        }}
      >
        <Typography
          variant="subtitle2"
          noWrap
          title={title}
          sx={{ fontWeight: 600, pr: 1, overflow: 'hidden', textOverflow: 'ellipsis' }}
        >
          {title}
        </Typography>
        {title !== registryTitle && (
          <Typography variant="caption" color="text.secondary" noWrap sx={{ display: 'block' }}>
            {registryTitle}
          </Typography>
        )}
      </Box>

      {/* 状态行 */}
      <Box sx={{ px: 1.25, py: 0.75, display: 'flex', alignItems: 'center', gap: 0.75 }}>
        <Chip
          size="small"
          label={t(`pipeline.state.${status}`)}
          color={STATUS_COLOR[status]}
          variant="outlined"
        />
        {runState?.durationMs !== undefined && (
          <Typography variant="caption" color="text.secondary" sx={{ fontVariantNumeric: 'tabular-nums' }}>
            {formatDuration(runState.durationMs)}
          </Typography>
        )}
      </Box>

      {/* 错误摘要 */}
      {runState?.error !== undefined && (
        <Tooltip title={runState.error.detail ?? runState.error.message}>
          <Box sx={{ px: 1.25, pb: 0.75 }}>
            <Typography variant="caption" color="error" noWrap sx={{ display: 'block' }}>
              {runState.error.message}
            </Typography>
          </Box>
        </Tooltip>
      )}

      {/* 预览缩略图：点击放大（PreviewDialog） */}
      {previewUrl !== undefined && previewUrl.length > 0 && (
        <Box sx={{ px: 1.25, pb: 1 }}>
          <Tooltip title={t('pipeline.previewTooltip')}>
            <Box
              component="img"
              src={previewUrl}
              alt={t('pipeline.previewAlt', { title })}
              onClick={handlePreview}
              sx={{
                display: 'block',
                width: '100%',
                borderRadius: 1,
                border: 1,
                borderColor: 'var(--vs-divider)',
                cursor: 'zoom-in',
              }}
            />
          </Tooltip>
        </Box>
      )}

      {/* 输入端口：普通节点 1 个；templateMatch 2 个（in / tmpl），固定像素锚点 */}
      <Handle type="target" position={Position.Left} id={INPUT_PORT_ID} style={{ top: PORT_MAIN_TOP }} isConnectable />
      <Box sx={{ ...portLabelSx, left: 6, top: PORT_MAIN_TOP, transform: 'translateY(-140%)' }}>
        {t('pipeline.port.in')}
      </Box>

      {isTemplate && (
        <>
          <Handle
            type="target"
            position={Position.Left}
            id={TEMPLATE_MATCH_TMPL_PORT}
            style={{ top: PORT_TMPL_TOP }}
            isConnectable
          />
          <Box sx={{ ...portLabelSx, left: 6, top: PORT_TMPL_TOP, transform: 'translateY(-140%)' }}>
            {t('pipeline.port.tmpl')}
          </Box>
        </>
      )}

      {/* 输出端口：固定 'out' */}
      <Handle type="source" position={Position.Right} id={OUTPUT_PORT_ID} style={{ top: PORT_MAIN_TOP }} isConnectable />
      <Box sx={{ ...portLabelSx, right: 6, top: PORT_MAIN_TOP, transform: 'translateY(-140%)' }}>
        {t('pipeline.port.out')}
      </Box>
    </Box>
  );
}

/** NodeCard（memo 包装，避免无关重渲染）。 */
export const NodeCard = memo(NodeCardComponent);

/** React Flow nodeTypes 映射（type='custom' → NodeCard）。 */
export const nodeTypes = { custom: NodeCard };
