/**
 * FlowCanvas —— React Flow 画布工作台（T09 画布层；v1.2 双主题化，01 §6）。
 *
 * 职责：把 pipelineStore 的领域图结构（PipelineNode / PipelineEdge）桥接为
 * React Flow 的节点与边，并把用户的画布交互回写 store。
 * - 节点：type='custom' → NodeCard（nodeTypes 映射），data 携带领域节点 + 运行态快照；
 * - 边：id/source/sourceHandle/target/targetHandle 直接来自 PipelineEdge；
 * - 拖拽位置：onNodesChange 的 position 变更 → store.updateNodePosition（store 内防抖落库）；
 * - 连线：onConnect → store.connect（校验与 toast 由 store 负责，本层不重复提示）；
 * - 删除：onNodesChange/onEdgesChange 的 remove 变更 → store.removeNode / store.removeEdge；
 * - 视口：onMoveEnd → updatePipelineViewport（契约未提供 viewport setter，
 *   由 store 模块导出的辅助函数承载）；
 * - 工具块拖入：onDragOver/onDrop + screenToFlowPosition → store.addNode。
 * - 锚点展开预览（v1.5.1）：构建 NodeCardData 时把各锚点的子节点摘要
 *   （标题 + 运行态）与展开切换回调一并下发，NodeCard 不直接订阅全量 nodes。
 *
 * 双主题化（01 §3.3 两条引用路径 + §6 画布专项）：
 * - Background/边/MiniMap nodeColor 为 SVG 属性位/JS 回调（不解析 var()）→
 *   useTheme().palette.vs.* 取当前模式具体 hex；
 * - Controls/MiniMap/Handle/选中边等 DOM 覆写 → sx 内 var(--vs-*)（随主题自动切换）。
 *
 * 红线：组件零 IndexedDB 直触；不 import 任何引擎/执行器实现。
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Box, GlobalStyles } from '@mui/material';
import { useTheme } from '@mui/material/styles';
import {
  Background,
  Controls,
  MiniMap,
  Position,
  ReactFlow,
  ReactFlowProvider,
  applyNodeChanges,
} from 'reactflow';
import type {
  Connection,
  Edge as RFEdge,
  EdgeChange,
  Node as RFNode,
  NodeChange,
  ReactFlowInstance,
} from 'reactflow';
import 'reactflow/dist/style.css';
import { useShallow } from 'zustand/react/shallow';
import { OUTPUT_PORT_ID } from '@shared/constants';
import { findPort, portsCompatible } from '@shared/contracts/ports';
import type {
  NodeId,
  NodeKind,
  NodeRunState,
  NodeRunStatus,
  PipelineNode,
  Point2D,
} from '@shared/types';
import { nodeTypes } from './NodeCard';
import type { NodeCardData, SubgraphChildSummary } from './NodeCard';
import { nodeTitle } from './nodeTitle';
import { selectPipelineNode, setSubgraphExpanded, updatePipelineViewport, enterSubgraph, usePipelineStore } from './usePipelineStore';
import { nodeLayer, visibleEdges, visibleNodes } from './subgraph';

/** 普通节点输入端口 id（与 engine/topoSort 的端口约定一致）。 */
const INPUT_PORT_ID = 'in';

/** 工具块拖入画布时使用的 dataTransfer MIME 类型（私有协议，避免与外部拖拽冲突）。 */
export const NODE_KIND_MIME = 'application/x-vision-studio-node-kind';

/** 视口比较容差（px / zoom），用于阻断「写回 store → 再 setViewport」的自激循环。 */
const VIEWPORT_EPSILON = 0.5;

/** 新节点落点的合法区间（画布坐标）：避免节点落在视口外导致「添加后看不见」。 */
const SPAWN_MIN = 0;

/** 新节点落点的合法区间上界（画布坐标）。 */
const SPAWN_MAX = 800;

/** 画布未挂载时的兜底落点计数器（模块级自增）。 */
let fallbackCounter = 0;

/**
 * 点击添加的落点序号计数器（模块级自增，不取模）。
 *
 * R-06：原先用 `nodes.length % 6` 计算偏移，会导致第 7 个节点与第 1 个重合
 * （节点被删除后总数回退也会复用旧槽位）。改为「本次会话的添加计数」，
 * 保证每次点击添加都落在**互不相同**的网格位上；画布清空（节点数归零）时计数归零。
 */
let spawnCounter = 0;

/** 节点卡片宽度（px，与 NodeCard 保持一致）：点击添加的网格列间距需大于它，避免节点重叠。 */
const NODE_CARD_WIDTH = 208;

/** 节点卡片高度（px，估算值）：点击添加的网格行间距需大于它，避免节点重叠。 */
const NODE_CARD_HEIGHT = 120;

/** 点击添加时每行可容纳的节点数。 */
const SPAWN_COLUMNS = 3;

/** 把落点坐标钳制到 [SPAWN_MIN, SPAWN_MAX] 区间内（保证新节点落在可视区域内）。 */
export function clampSpawnPosition(value: number): number {
  if (!Number.isFinite(value)) {
    return SPAWN_MIN;
  }
  return Math.min(SPAWN_MAX, Math.max(SPAWN_MIN, value));
}

/**
 * 由落点序号计算网格偏移（相对画布中心）。
 * - 列 = index % SPAWN_COLUMNS，行 = floor(index / SPAWN_COLUMNS)；
 * - 网格步长大于卡片尺寸，保证**任意两个节点都不重叠**；
 * - 行号用「奇偶交替展开」映射（0, -1, 1, -2, 2 …）：该映射是**单射**的
 *   （不同行号必得不同偏移，且相邻行号至少相差 1 格），
 *   同时让新增节点簇始终围绕画布中心展开，不会单向漂移出视口。
 */
function spawnGridOffset(index: number): { dx: number; dy: number } {
  const column = index % SPAWN_COLUMNS;
  const row = Math.floor(index / SPAWN_COLUMNS);
  // 单射的居中行映射：偶数行向下、奇数行向上交替展开
  const rowOffset = row % 2 === 0 ? row / 2 : -(row + 1) / 2;
  return {
    dx: (column - (SPAWN_COLUMNS - 1) / 2) * (NODE_CARD_WIDTH + 32),
    dy: rowOffset * (NODE_CARD_HEIGHT + 24),
  };
}

/**
 * 兜底落点：画布实例不可用时（画布未挂载 / 尚未完成初始化）使用。
 * 采用模块级自增阶梯，避免多次回退添加时节点全部重叠于原点。
 */
export function fallbackSpawnPosition(): Point2D {
  const index = fallbackCounter % 6;
  fallbackCounter += 1;
  const offset = spawnGridOffset(index);
  return {
    x: clampSpawnPosition(offset.dx + SPAWN_MIN),
    y: clampSpawnPosition(offset.dy + SPAWN_MIN),
  };
}

/**
 * 画布操作桥：供 ToolPalette 在「点击添加」时取得画布中心坐标。
 * FlowCanvas 挂载时注册、卸载时注销；ToolPalette 不直接依赖 React Flow Provider。
 */
export interface CanvasBridge {
  /** 在画布可视中心添加一个工具块节点。 */
  addNodeAtCenter(kind: NodeKind): void;
}

/** 当前注册的画布桥（模块级单例；未挂载画布时为 null）。 */
let canvasBridge: CanvasBridge | null = null;

/** 注册画布桥（FlowCanvas 挂载时调用）。 */
export function registerCanvasBridge(bridge: CanvasBridge | null): void {
  canvasBridge = bridge;
}

/** 读取当前画布桥（ToolPalette 使用；未挂载返回 null）。 */
export function getCanvasBridge(): CanvasBridge | null {
  return canvasBridge;
}

/** 领域节点 → React Flow 节点（保留 React Flow 内部测量尺寸，避免节点被判定未初始化）。 */
function toFlowNode(
  node: PipelineNode,
  runState: NodeRunState | undefined,
  selected: boolean,
  measured: RFNode | undefined,
  childCount: number | undefined,
  children: SubgraphChildSummary[] | undefined,
  onEnterSubgraph: ((id: NodeId) => void) | undefined,
  onToggleExpanded: ((id: NodeId, expanded: boolean) => void) | undefined,
): RFNode<NodeCardData> {
  return {
    id: node.id,
    type: 'custom',
    position: { x: node.position.x, y: node.position.y },
    data: {
      node,
      runState,
      // v1.5：子图锚点卡片额外携带内部节点数与进入回调
      // v1.5.1：再携带展开态、子节点摘要（展开预览）与展开切换回调
      ...(node.kind === 'subgraph'
        ? {
            subgraphChildCount: childCount,
            onEnterSubgraph,
            subgraphExpanded: node.expanded,
            subgraphChildren: children,
            onToggleExpanded,
          }
        : {}),
    },
    selected,
    sourcePosition: Position.Right,
    targetPosition: Position.Left,
    // 保留 React Flow 内部测量到的尺寸，避免重建 internals 时节点被判定为「未初始化」
    width: measured?.width,
    height: measured?.height,
  };
}

/** 画布主体（依赖 ReactFlowProvider 提供的实例上下文）。 */
function FlowCanvasInner(): JSX.Element {
  const { nodes: allNodes, edges: storeEdges, states, selectedNodeId, viewport, activeSubgraphId } = usePipelineStore(
    useShallow((s) => ({
      nodes: s.nodes,
      edges: s.edges,
      states: s.states,
      selectedNodeId: s.selectedNodeId,
      viewport: s.viewport,
      activeSubgraphId: s.activeSubgraphId,
    })),
  );
  // v1.5：画布只渲染当前编辑层（主图或子图）的节点与边
  const storeNodes = useMemo(
    () => visibleNodes({ nodes: allNodes, activeSubgraphId }),
    [allNodes, activeSubgraphId],
  );
  const updateNodePosition = usePipelineStore((s) => s.updateNodePosition);
  const removeNode = usePipelineStore((s) => s.removeNode);
  const removeEdge = usePipelineStore((s) => s.removeEdge);
  const connect = usePipelineStore((s) => s.connect);
  const addNode = usePipelineStore((s) => s.addNode);
  // SVG 属性位/JS 回调专用路径：取当前模式具体 hex（不解析 var()，01 §3.3）
  const theme = useTheme();
  const vs = theme.palette.vs;

  const wrapperRef = useRef<HTMLDivElement | null>(null);
  const instanceRef = useRef<ReactFlowInstance | null>(null);

  /** React Flow 侧节点集合（本地即时渲染源；结构同步自 store）。 */
  const [flowNodes, setFlowNodes] = useState<RFNode<NodeCardData>[]>([]);

  /** store → React Flow 节点同步：结构/状态/选中变化时重建，保留内部测量尺寸。 */
  useEffect(() => {
    const instance = instanceRef.current;
    const measuredMap = new Map<string, RFNode>();
    if (instance !== null) {
      for (const n of instance.getNodes()) {
        measuredMap.set(n.id, n);
      }
    }
    // 子图内部节点计数（锚点卡片展示与进入回调的数据源），
    // v1.5.1 同一处扩展为 childMap：展开态内联预览所需的子节点摘要（标题 + 运行态）。
    const childCountMap = new Map<NodeId, number>();
    const childMap = new Map<NodeId, SubgraphChildSummary[]>();
    for (const n of allNodes) {
      const layer = n.parentNodeId;
      if (layer !== undefined) {
        childCountMap.set(layer, (childCountMap.get(layer) ?? 0) + 1);
        const list = childMap.get(layer) ?? [];
        list.push({ title: nodeTitle(n), status: states[n.id]?.status ?? 'idle' });
        childMap.set(layer, list);
      }
    }
    setFlowNodes((prev) => {
      const prevMap = new Map(prev.map((n) => [n.id, n]));
      return storeNodes.map((node) => {
        const measured = measuredMap.get(node.id) ?? prevMap.get(node.id);
        return toFlowNode(
          node,
          states[node.id],
          node.id === selectedNodeId,
          measured,
          childCountMap.get(node.id),
          childMap.get(node.id),
          enterSubgraph,
          setSubgraphExpanded,
        );
      });
    });
  }, [storeNodes, allNodes, states, selectedNodeId]);

  /**
   * 画布清空（store.clear / 删除全部节点）时把点击添加的落点序号归零，
   * 使「清空后重新搭建」从画布中心重新开始阶梯排布，而不是沿用旧计数偏移到很远。
   */
  useEffect(() => {
    if (storeNodes.length === 0) {
      spawnCounter = 0;
    }
  }, [storeNodes.length]);

  /**
   * 视口恢复：store.viewport 变化（切项目载入项目视口）时同步到 React Flow。
   * 用容差比较避免「写回 store → 再 setViewport」的自激循环。
   */
  useEffect(() => {
    const instance = instanceRef.current;
    if (instance === null || viewport === undefined) {
      return;
    }
    const current = instance.getViewport();
    const same =
      Math.abs(current.x - viewport.x) < VIEWPORT_EPSILON &&
      Math.abs(current.y - viewport.y) < VIEWPORT_EPSILON &&
      Math.abs(current.zoom - viewport.zoom) < VIEWPORT_EPSILON;
    if (same) {
      return;
    }
    instance.setViewport(viewport);
  }, [viewport]);

  /** 领域边 → React Flow 边（默认样式取 palette.vs.edge，选中态由 CSS 兜底 + selected 覆写）。 */
  const flowEdges: RFEdge[] = useMemo(
    () =>
      visibleEdges({ nodes: storeNodes, edges: storeEdges, activeSubgraphId }).map((edge) => ({
        id: edge.id,
        source: edge.source,
        sourceHandle: edge.sourcePort,
        target: edge.target,
        targetHandle: edge.targetPort,
      })),
    [storeNodes, storeEdges, activeSubgraphId],
  );

  /** 节点变更：本地即时应用 + 回写 store（位置/删除/选中）。 */
  const handleNodesChange = useCallback(
    (changes: NodeChange[]): void => {
      setFlowNodes((prev) => applyNodeChanges(changes, prev));

      let selectedId: NodeId | null = null;
      let hasSelectChange = false;
      for (const change of changes) {
        switch (change.type) {
          case 'position': {
            if (change.position !== undefined) {
              updateNodePosition(change.id, { x: change.position.x, y: change.position.y });
            }
            break;
          }
          case 'remove': {
            removeNode(change.id);
            break;
          }
          case 'select': {
            hasSelectChange = true;
            // React Flow 切换选中时会同时下发「旧节点取消 + 新节点选中」两条变更，
            // 这里取「被选中的那条」为准（存在多条时以最后一条为准）。
            if (change.selected) {
              selectedId = change.id;
            }
            break;
          }
          default: {
            // dimensions 等变更仅影响 React Flow 内部测量，不回写 store
            break;
          }
        }
      }
      if (hasSelectChange) {
        selectPipelineNode(selectedId);
      }
    },
    // selectPipelineNode 为模块级辅助函数（非响应式值），不需要进入依赖数组。
    [removeNode, updateNodePosition],
  );

  /** 边变更：仅处理删除（选中态由 React Flow 内部维护）。 */
  const handleEdgesChange = useCallback(
    (changes: EdgeChange[]): void => {
      for (const change of changes) {
        if (change.type === 'remove') {
          removeEdge(change.id);
        }
      }
    },
    [removeEdge],
  );

  /** 连线：交由 store 校验（失败原因由 store toast，本层不重复提示）。 */
  const handleConnect = useCallback(
    (params: Connection): void => {
      if (params.source === null || params.target === null) {
        return;
      }
      connect(
        { nodeId: params.source, port: params.sourceHandle ?? OUTPUT_PORT_ID },
        { nodeId: params.target, port: params.targetHandle ?? INPUT_PORT_ID },
      );
    },
    [connect],
  );

  /**
   * 连线拖拽时的即时类型校验（v1.4）：引脚存在 + 数据类型兼容。
   * 不兼容的端点直接不允许落下；store.connect 侧仍保留完整校验作为最终防线。
   */
  const isValidConnection = useCallback(
    (connection: Connection): boolean => {
      if (connection.source === null || connection.target === null) {
        return false;
      }
      const source = storeNodes.find((n) => n.id === connection.source);
      const target = storeNodes.find((n) => n.id === connection.target);
      if (source === undefined || target === undefined) {
        return false;
      }
      // v1.5 跨层防线：两端必须同层（画布本就只渲染同层节点，此为兜底）
      if (nodeLayer(source) !== nodeLayer(target)) {
        return false;
      }
      const sourcePort = findPort(source, 'out', connection.sourceHandle ?? OUTPUT_PORT_ID);
      const targetPort = findPort(target, 'in', connection.targetHandle ?? INPUT_PORT_ID);
      return (
        sourcePort !== undefined &&
        targetPort !== undefined &&
        portsCompatible(sourcePort, targetPort)
      );
    },
    [storeNodes],
  );

  /** 点击节点：同步选中态到 store（参数面板据此联动）。 */
  const handleNodeClick = useCallback(
    (_event: React.MouseEvent, node: RFNode): void => {
      selectPipelineNode(node.id);
    },
    [],
  );

  /** 视口变化结束：回写 store（store 内防抖落库）。 */
  const handleMoveEnd = useCallback(
    (_event: unknown, viewport: { x: number; y: number; zoom: number }): void => {
      updatePipelineViewport({ x: viewport.x, y: viewport.y, zoom: viewport.zoom });
    },
    [],
  );

  /** React Flow 初始化：保存实例，并恢复项目保存过的视口。 */
  const handleInit = useCallback((instance: ReactFlowInstance): void => {
    instanceRef.current = instance;
    const saved = usePipelineStore.getState().viewport;
    if (saved !== undefined) {
      instance.setViewport(saved);
    }
  }, []);

  /** 拖拽进入画布：允许放置。 */
  const handleDragOver = useCallback((event: React.DragEvent): void => {
    event.preventDefault();
    event.dataTransfer.dropEffect = 'move';
  }, []);

  /** 放下工具块：按落点换算为画布坐标并新增节点。 */
  const handleDrop = useCallback(
    (event: React.DragEvent): void => {
      event.preventDefault();
      const raw = event.dataTransfer.getData(NODE_KIND_MIME);
      const instance = instanceRef.current;
      if (raw.length === 0 || instance === null) {
        return;
      }
      const kind = raw as NodeKind;
      const position = instance.screenToFlowPosition({ x: event.clientX, y: event.clientY });
      addNode(kind, { x: position.x, y: position.y });
    },
    [addNode],
  );

  /** 注册画布桥（供 ToolPalette 点击添加）：取画布可视中心作为落点。 */
  useEffect(() => {
    registerCanvasBridge({
      addNodeAtCenter: (kind: NodeKind): void => {
        const instance = instanceRef.current;
        const rect = wrapperRef.current?.getBoundingClientRect();
        if (instance === null || rect === undefined) {
          addNode(kind, fallbackSpawnPosition());
          return;
        }
        const center = instance.screenToFlowPosition({
          x: rect.left + rect.width / 2,
          y: rect.top + rect.height / 2,
        });
        // 连续点击添加时做网格偏移，避免节点完全重叠。
        // R-06：用「本次会话的添加计数」而非 nodes.length % 6，
        // 否则第 7 个节点会与第 1 个重合（删除节点也会导致槽位复用）。
        const offsetIndex = spawnCounter;
        spawnCounter += 1;
        const offset = spawnGridOffset(offsetIndex);
        addNode(kind, {
          x: clampSpawnPosition(center.x + offset.dx),
          y: clampSpawnPosition(center.y + offset.dy),
        });
      },
    });
    return () => {
      registerCanvasBridge(null);
    };
  }, [addNode]);

  /**
   * MiniMap 节点配色：按运行状态取 palette.vs.minimapNode（双主题各 5 值，01 §2.4）。
   * nodeColor 是 JS 回调（SVG fill 不解析 var()），必须传具体 hex。
   */
  const nodeColor = useCallback(
    (node: RFNode): string => {
      const data = node.data as NodeCardData | undefined;
      const status: NodeRunStatus = data?.runState?.status ?? 'idle';
      return vs.minimapNode[status];
    },
    [vs],
  );

  return (
    <Box
      ref={wrapperRef}
      className="vs-flow-theme"
      sx={{ position: 'relative', width: '100%', height: '100%', minHeight: 0 }}
      onDragOver={handleDragOver}
      onDrop={handleDrop}
    >
      <ReactFlow
        nodes={flowNodes}
        edges={flowEdges}
        nodeTypes={nodeTypes}
        onNodesChange={handleNodesChange}
        onEdgesChange={handleEdgesChange}
        onConnect={handleConnect}
        isValidConnection={isValidConnection}
        onNodeClick={handleNodeClick}
        onMoveEnd={handleMoveEnd}
        onInit={handleInit}
        minZoom={0.2}
        maxZoom={2.5}
        deleteKeyCode={['Backspace', 'Delete']}
        proOptions={{ hideAttribution: true }}
        defaultEdgeOptions={{ style: { stroke: vs.edge, strokeWidth: 1.6 } }}
      >
        {/* 画布容器底色 + React Flow 控件主题化（01 §6.2 要点 4/5/6）：
            DOM 覆写走 var(--vs-*)，随 data-vs-theme 自动切换，无需重渲染。
            用 GlobalStyles 注入全局 <style>（Emotion 管理，标签默认不可见）；
            切勿改回「用 Box 伪装 style 标签并覆写 display:block」——
            覆写 display 会让 style 的 textContent（CSS 源码）当作文本渲染在画布上。 */}
        <GlobalStyles
          styles={`
            .vs-flow-theme { background: var(--vs-canvas-bg); }
            .vs-flow-theme .react-flow__edge-path { stroke: var(--vs-edge); }
            .vs-flow-theme .react-flow__edge.selected .react-flow__edge-path {
              stroke: var(--vs-edge-selected);
              stroke-width: 2;
            }
            .vs-flow-theme .react-flow__connection-path {
              stroke: var(--vs-edge-selected);
              stroke-width: 2;
            }
            .vs-flow-theme .react-flow__handle {
              width: 10px;
              height: 10px;
              background: var(--vs-handle-bg);
              border-color: var(--vs-handle-border);
              border-width: 2px;
            }
            .vs-flow-theme .react-flow__handle.connectablestart:hover,
            .vs-flow-theme .react-flow__handle.connectableend:hover {
              border-color: var(--vs-edge-selected);
            }
            .vs-flow-theme .react-flow__controls {
              border-radius: 8px;
              overflow: hidden;
              box-shadow: var(--vs-shadow-2);
            }
            .vs-flow-theme .react-flow__controls-button {
              background: var(--vs-controls-bg);
              border-color: var(--vs-controls-border);
              color: var(--vs-controls-icon);
              border-radius: 0;
              border-bottom: 1px solid var(--vs-controls-border);
            }
            .vs-flow-theme .react-flow__controls-button svg { fill: currentColor; }
            .vs-flow-theme .react-flow__controls-button:hover { background: var(--vs-bg-hover); }
            .vs-flow-theme .react-flow__minimap {
              border-radius: 8px;
              border: 1px solid var(--vs-divider);
              background-color: var(--vs-minimap-bg);
            }
            .vs-flow-theme .react-flow__minimap-mask { fill: var(--vs-minimap-mask); }
          `}
        />
        <Background gap={18} size={1} color={vs.canvasGrid} />
        <Controls showInteractive={false} />
        <MiniMap pannable zoomable nodeColor={nodeColor} nodeStrokeWidth={2} />
      </ReactFlow>
    </Box>
  );
}

/**
 * FlowCanvas：React Flow 画布。
 * 内部自带 ReactFlowProvider（React Flow 的 Wrapper 组件在已有 Provider 时不再重复包裹，
 * 因此上层 PipelineWorkbench 是否再包一层均可正常工作）。
 */
export default function FlowCanvas(): JSX.Element {
  return (
    <ReactFlowProvider>
      <FlowCanvasInner />
    </ReactFlowProvider>
  );
}
