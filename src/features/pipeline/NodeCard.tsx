/**
 * NodeCard —— React Flow 自定义节点组件（T09 画布层；v1.2 双主题 + i18n）。
 *
 * 职责：渲染单个工具块节点的「标题 / 运行状态 / 耗时 / 错误摘要 / 输入输出端口」。
 * - 标题：nodeTitle(node)（用户别名 > tools 字典/注册表标题 > 兜底，与面板层同一口径）；
 * - 状态徽标：idle/running/ok/error/cancelled → pipeline.state.*（语言切换即时刷新）；
 * - 引脚（v1.4）：统一从 @shared/contracts/ports 读取——内建图像口（in/tmpl/out）、
 *   常见输出口（数量/表格/矩形框/掩码/摘要）与用户自定义口，按数据类型着色并动态排布；
 * - 选中态：React Flow 通过 NodeProps.selected 传入，本组件据此高亮边框。
 * - 预览入口：点击卡片上的预览缩略图 → 派发 `vs:pipeline:preview` 自定义事件，
 *   由 PipelineWorkbench 监听并打开 PreviewDialog（跨层通信，不直接引用面板层组件）。
 * - 重命名入口（v1.5.1）：锚点卡片上的重命名按钮 → 派发 `vs:pipeline:subgraph-rename`
 *   自定义事件，由 PipelineWorkbench 监听并打开重命名 Dialog（同一跨层通信模式）。
 * - 展开预览（v1.5.1）：锚点卡片可切换展开态（expanded 随图落库，刷新后保持），
 *   展开时由 FlowCanvas 下发的子节点摘要内联呈现（状态色点 + 标题）。
 *
 * 双主题化（01 §3.5 迁移清单 + §6.2 要点 3）：
 * - 选中 boxShadow → var(--vs-node-ring) + token 阴影；标题条 → --vs-bg-selected/--vs-node-titlebar；
 * - 边框 → --vs-node-border(-selected)；卡片底 → --vs-node-bg。
 *
 * 红线：本组件不 import 任何 OpenCV / 引擎 / 执行器实现，
 * 只读取注册表元信息（@domain/tools 的 getTool）与 store 下发的运行态快照。
 */
import { Fragment, memo, useCallback } from 'react';
import { Box, Chip, IconButton, Stack, Tooltip, Typography } from '@mui/material';
import AccountTreeOutlined from '@mui/icons-material/AccountTreeOutlined';
import EditOutlined from '@mui/icons-material/EditOutlined';
import ExpandLessOutlined from '@mui/icons-material/ExpandLessOutlined';
import ExpandMoreOutlined from '@mui/icons-material/ExpandMoreOutlined';
import OpenInNewOutlined from '@mui/icons-material/OpenInNewOutlined';
import { Handle, Position } from 'reactflow';
import type { NodeProps } from 'reactflow';
import { getTool } from '@domain/tools';
import {
  PORT_TYPE_COLOR,
  countFromRunState,
  inputPortsFor,
  outputPortsFor,
  portLabel,
} from '@shared/contracts/ports';
import { formatDuration } from '@shared/utils/format';
import { useTranslation, useToolText } from '@shared/i18n';
import type { MessageKey } from '@shared/i18n';
import type { NodeId, NodeRunState, NodeRunStatus, PipelineNode } from '@shared/types';
import type { ToolMeta } from '@shared/contracts/executor';
import { nodeTitle } from './nodeTitle';

/** 节点卡片宽度（px），与端口标签排版对齐。 */
const CARD_WIDTH = 208;

/**
 * 引脚相对卡片顶部的固定像素偏移：卡片高度会随错误摘要/预览缩略图变化，
 * 用百分比定位会让 Handle 与标签一起漂移，与 React Flow 连线锚点脱节。
 * Handle 与标签共用同一组常量，保证视觉位置与连线锚点始终一致。
 * 引脚行数随自定义引脚增加，卡片最小高度按行数动态扩张。
 */
const PORT_TOP_START = 76;
const PORT_ROW_GAP = 22;

/** 画布层派发预览请求的自定义事件名（与 PipelineWorkbench 监听保持一致）。 */
export const PREVIEW_EVENT = 'vs:pipeline:preview';

/** 【v1.5.1】画布层派发子图重命名请求的自定义事件名（与 PipelineWorkbench 监听保持一致）。 */
export const SUBGRAPH_RENAME_EVENT = 'vs:pipeline:subgraph-rename';

/** 预览请求事件 detail 结构。 */
interface PreviewEventDetail {
  nodeId: NodeId;
}

/** 重命名请求事件 detail 结构。 */
interface RenameEventDetail {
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
  /** 【v1.5】子图锚点专用：内部节点数与进入子图的回调（双击/按钮进入 Tab）。 */
  subgraphChildCount?: number;
  onEnterSubgraph?: (id: NodeId) => void;
  /** 【v1.5.1】锚点展开态（随图持久化；缺省 = 收起）。 */
  subgraphExpanded?: boolean;
  /** 【v1.5.1】展开态内联预览的子节点摘要（标题 + 运行状态）；空子图为空数组。 */
  subgraphChildren?: SubgraphChildSummary[];
  /** 【v1.5.1】切换锚点展开态（状态改写与落库由 store.setSubgraphExpanded 承载）。 */
  onToggleExpanded?: (id: NodeId, expanded: boolean) => void;
}

/** 【v1.5.1】锚点展开态内联预览的子节点行（由 FlowCanvas 从 store 派生，卡片自身不订阅全量 nodes）。 */
export interface SubgraphChildSummary {
  /** 子节点显示名（nodeTitle 统一口径：用户别名 > 注册表标题）。 */
  title: string;
  /** 运行状态（缺省 idle），仅用于状态色点着色。 */
  status: NodeRunStatus;
}

/** 展开预览子节点行的状态色点（与上方状态徽标 STATUS_COLOR 同源映射）。 */
const STATUS_DOT_COLOR: Record<
  NodeRunStatus,
  'text.disabled' | 'info.main' | 'success.main' | 'error.main' | 'warning.main'
> = {
  idle: 'text.disabled',
  running: 'info.main',
  ok: 'success.main',
  error: 'error.main',
  cancelled: 'warning.main',
};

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
  const {
    node,
    runState,
    subgraphChildCount,
    onEnterSubgraph,
    subgraphExpanded,
    subgraphChildren,
    onToggleExpanded,
  } = data;
  const meta = readMeta(node);
  const isSubgraphAnchor = node.kind === 'subgraph';
  const status: NodeRunStatus = runState?.status ?? 'idle';
  const previewUrl = runState?.previewUrl;
  const { t } = useTranslation();
  const toolText = useToolText();
  // 引脚口径统一走契约目录：内建图像口 + 常见输出口 + 用户自定义口
  const inputPins = inputPortsFor(node);
  const outputPins = outputPortsFor(node);
  const pinRows = Math.max(inputPins.length, outputPins.length);
  const minHeight = Math.max(132, PORT_TOP_START + pinRows * PORT_ROW_GAP + 8);
  const translatePort = (key: string): string => t(key as MessageKey);
  const resultCount = countFromRunState(runState);

  // 标题口径：用户别名 > tools 字典/注册表标题 > 兜底「未知工具块」
  // 子图锚点：别名/元数据标题（创建时已写入 title），缺省回落「子图」
  const registryTitle = isSubgraphAnchor
    ? t('pipeline.subgraph.title')
    : meta.title.length > 0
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

  /** 【v1.5.1】派发重命名请求事件（由 PipelineWorkbench 打开重命名 Dialog）。 */
  const handleRenameRequest = useCallback(
    (event: React.MouseEvent): void => {
      event.stopPropagation();
      const detail: RenameEventDetail = { nodeId: node.id };
      window.dispatchEvent(new CustomEvent<RenameEventDetail>(SUBGRAPH_RENAME_EVENT, { detail }));
    },
    [node.id],
  );

  /** 【v1.5.1】切换锚点展开态（expanded 随图落库，刷新后保持）。 */
  const handleToggleExpanded = useCallback(
    (event: React.MouseEvent): void => {
      event.stopPropagation();
      onToggleExpanded?.(node.id, !(subgraphExpanded ?? false));
    },
    [node.id, onToggleExpanded, subgraphExpanded],
  );

  /** 【v1.5】双击子图锚点进入子图 Tab 编辑。 */
  const handleDoubleClick = useCallback(
    (event: React.MouseEvent): void => {
      if (!isSubgraphAnchor || onEnterSubgraph === undefined) {
        return;
      }
      event.stopPropagation();
      onEnterSubgraph(node.id);
    },
    [isSubgraphAnchor, node.id, onEnterSubgraph],
  );

  return (
    <Box
      sx={{
        width: CARD_WIDTH,
        // 按引脚行数扩张，避免自定义引脚的 Handle 被 overflow:hidden 裁切
        minHeight,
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
      onDoubleClick={handleDoubleClick}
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
        {isSubgraphAnchor ? (
          <>
            <AccountTreeOutlined sx={{ fontSize: 16, color: 'primary.main' }} />
            <Chip
              size="small"
              variant="outlined"
              label={t('pipeline.subgraph.nodeCount', { count: subgraphChildCount ?? 0 })}
            />
            <Box sx={{ flex: 1 }} />
            <Tooltip title={t('pipeline.subgraph.rename')}>
              <IconButton
                data-testid="subgraph-rename"
                size="small"
                aria-label={t('pipeline.subgraph.renameAria')}
                onClick={handleRenameRequest}
                sx={{ p: 0.25 }}
              >
                <EditOutlined sx={{ fontSize: 16 }} />
              </IconButton>
            </Tooltip>
            <Tooltip title={t('pipeline.subgraph.enterTooltip')}>
              <OpenInNewOutlined
                data-testid="subgraph-enter"
                sx={{ fontSize: 16, color: 'text.secondary', cursor: 'pointer' }}
                onClick={(event) => {
                  event.stopPropagation();
                  onEnterSubgraph?.(node.id);
                }}
              />
            </Tooltip>
          </>
        ) : (
          <>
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
          </>
        )}
      </Box>

      {/* 子图锚点提示行 */}
      {isSubgraphAnchor && (
        <Box sx={{ px: 1.25, pb: 0.75 }}>
          <Typography variant="caption" color="text.secondary" sx={{ display: 'block' }}>
            {t('pipeline.subgraph.anchorHint')}
          </Typography>
          {/* 【v1.5.1】展开态内联预览：切换按钮 + 子节点摘要列表（expanded 随图落库） */}
          <Box sx={{ display: 'flex', justifyContent: 'flex-end' }}>
            <Tooltip
              title={t(subgraphExpanded ? 'pipeline.subgraph.collapseTooltip' : 'pipeline.subgraph.expandTooltip')}
            >
              <IconButton
                data-testid="subgraph-expand"
                size="small"
                aria-label={t('pipeline.subgraph.expandTooltip')}
                aria-expanded={subgraphExpanded ?? false}
                onClick={handleToggleExpanded}
                sx={{ p: 0.25 }}
              >
                {subgraphExpanded ? (
                  <ExpandLessOutlined sx={{ fontSize: 16 }} />
                ) : (
                  <ExpandMoreOutlined sx={{ fontSize: 16 }} />
                )}
              </IconButton>
            </Tooltip>
          </Box>
          {subgraphExpanded && (
            <Box sx={{ pt: 0.5 }}>
              {(subgraphChildren ?? []).length === 0 ? (
                <Typography variant="caption" color="text.secondary" sx={{ display: 'block' }}>
                  {t('pipeline.subgraph.childrenEmpty')}
                </Typography>
              ) : (
                <Stack spacing={0.25} sx={{ maxHeight: 128, overflowY: 'auto' }}>
                  {(subgraphChildren ?? []).map((child) => (
                    <Box key={child.title} sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>
                      <Box
                        sx={{
                          width: 8,
                          height: 8,
                          borderRadius: '50%',
                          flexShrink: 0,
                          bgcolor: STATUS_DOT_COLOR[child.status],
                        }}
                      />
                      <Typography variant="caption" color="text.primary" noWrap>
                        {child.title}
                      </Typography>
                    </Box>
                  ))}
                </Stack>
              )}
            </Box>
          )}
        </Box>
      )}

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

      {/* 输入引脚（v1.4：内建 + 自定义，按类型着色，固定像素锚点与标签对齐） */}
      {inputPins.map((port, index) => {
        const top = PORT_TOP_START + index * PORT_ROW_GAP;
        return (
          <Fragment key={port.id}>
            <Handle
              type="target"
              position={Position.Left}
              id={port.id}
              style={{ top, background: PORT_TYPE_COLOR[port.dataType] }}
              title={`${portLabel(port, translatePort)} · ${t(`pipeline.portType.${port.dataType}` as MessageKey)}`}
              isConnectable
            />
            <Box sx={{ ...portLabelSx, left: 6, top, transform: 'translateY(-140%)' }}>
              {portLabel(port, translatePort)}
            </Box>
          </Fragment>
        );
      })}

      {/* 输出引脚（v1.4：主图像口 + 常见输出口 + 自定义口；结构化口显示本轮结果数量） */}
      {outputPins.map((port, index) => {
        const top = PORT_TOP_START + index * PORT_ROW_GAP;
        const showCount = port.dataType !== 'image' && resultCount !== null;
        return (
          <Fragment key={port.id}>
            <Handle
              type="source"
              position={Position.Right}
              id={port.id}
              style={{ top, background: PORT_TYPE_COLOR[port.dataType] }}
              title={`${portLabel(port, translatePort)} · ${t(`pipeline.portType.${port.dataType}` as MessageKey)}`}
              isConnectable
            />
            <Box sx={{ ...portLabelSx, right: 6, top, transform: 'translateY(-140%)' }}>
              {portLabel(port, translatePort)}
              {showCount ? ` · ${t('pipeline.portValueCount', { count: resultCount })}` : ''}
            </Box>
          </Fragment>
        );
      })}
    </Box>
  );
}

/** NodeCard（memo 包装，避免无关重渲染）。 */
export const NodeCard = memo(NodeCardComponent);

/** React Flow nodeTypes 映射（type='custom' → NodeCard）。 */
export const nodeTypes = { custom: NodeCard };
