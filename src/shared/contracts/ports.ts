/**
 * 引脚（Port）契约目录（v1.4 引脚扩展）。
 *
 * 背景：v1.3 及以前只有图像引脚（'in'/'tmpl' 输入、'out' 输出），全部端口在
 * NodeCard / topoSort / 引擎中硬编码。v1.4 把引脚收口到本目录：
 * - 内建输入引脚（图像 / 模板）；
 * - 常见输出引脚（数量 / 表格 / 矩形框 / 掩码 / 文本摘要），按工具种类声明；
 * - 用户自定义引脚（挂在 PipelineNode.customPorts 上随图持久化）。
 *
 * 职责边界：本文件是纯契约层和目录，只依赖 shared/types 与 shared/constants，
 * 不 import 引擎 / React / 持久化实现；画布、校验、引擎共用同一口径，避免多处硬编码漂移。
 * 连线兼容规则、派生值口径也集中在此，UI 与引擎对同一引脚得到相同结论。
 */
import { OUTPUT_PORT_ID, TEMPLATE_MATCH_TMPL_PORT } from '../constants';
import type {
  CustomPort,
  NodeKind,
  NodeRunState,
  PipelineNode,
  PortDataType,
  PreviewPayload,
  RectShape,
  SegMask,
  TableRow,
} from '../types';

/** 引脚定义（内建与自定义统一形态）。 */
export interface PortDef {
  /** 节点内唯一 id，同时作为边上的 sourcePort / targetPort */
  id: string;
  /** 默认显示名；自定义引脚为用户输入，内建引脚为 i18n 回退中文 */
  label: string;
  direction: 'in' | 'out';
  dataType: PortDataType;
  /** true = 工具自带引脚（不可删除）；false = 用户自定义引脚 */
  builtin: boolean;
  /** i18n key（存在时 UI 优先解析；自定义引脚无 key，直接显示 label） */
  labelKey?: string;
}

/** 全部引脚数据类型（编辑器下拉顺序即此顺序）。 */
export const PORT_DATA_TYPES: readonly PortDataType[] = [
  'image',
  'number',
  'text',
  'table',
  'rects',
  'mask',
  'any',
];

/**
 * 引脚类型配色（内联到 React Flow Handle）。
 * 不采用主题 CSS 变量：Handle 的边框/底色需要在深浅主题下都能分辨类型，
 * 固定色相 + 全局 --vs-handle-* 的形状尺寸约束即可满足双主题可读性。
 */
export const PORT_TYPE_COLOR: Record<PortDataType, string> = {
  image: '#4caf50',
  number: '#ff9800',
  text: '#2196f3',
  table: '#9c27b0',
  rects: '#f44336',
  mask: '#00bcd4',
  any: '#9e9e9e',
};

/** 内建输入：主图像口（契约 id 不变）。 */
const MAIN_IN: PortDef = {
  id: 'in',
  label: '图像',
  direction: 'in',
  dataType: 'image',
  builtin: true,
  labelKey: 'pipeline.port.in',
};

/** 内建输入：模板图像口（仅 templateMatch）。 */
const TEMPLATE_IN: PortDef = {
  id: TEMPLATE_MATCH_TMPL_PORT,
  label: '模板',
  direction: 'in',
  dataType: 'image',
  builtin: true,
  labelKey: 'pipeline.port.tmpl',
};

/** 内建输出：主图像口（契约 id 不变）。 */
const MAIN_OUT: PortDef = {
  id: OUTPUT_PORT_ID,
  label: '输出',
  direction: 'out',
  dataType: 'image',
  builtin: true,
  labelKey: 'pipeline.port.out',
};

/** 常见输出引脚模板：结果数量。 */
const COUNT_OUT: PortDef = {
  id: 'count',
  label: '数量',
  direction: 'out',
  dataType: 'number',
  builtin: true,
  labelKey: 'pipeline.portLabel.count',
};

/** 常见输出引脚模板：表格。 */
const TABLE_OUT: PortDef = {
  id: 'table',
  label: '表格',
  direction: 'out',
  dataType: 'table',
  builtin: true,
  labelKey: 'pipeline.portLabel.table',
};

/** 常见输出引脚模板：矩形框（检测框 / 模板命中 / 轮廓包围盒）。 */
const RECTS_OUT: PortDef = {
  id: 'rects',
  label: '矩形框',
  direction: 'out',
  dataType: 'rects',
  builtin: true,
  labelKey: 'pipeline.portLabel.rects',
};

/** 常见输出引脚模板：分割掩码。 */
const MASKS_OUT: PortDef = {
  id: 'masks',
  label: '掩码',
  direction: 'out',
  dataType: 'mask',
  builtin: true,
  labelKey: 'pipeline.portLabel.masks',
};

/** 常见输出引脚模板：文本摘要。 */
const TEXT_OUT: PortDef = {
  id: 'text',
  label: '摘要',
  direction: 'out',
  dataType: 'text',
  builtin: true,
  labelKey: 'pipeline.portLabel.text',
};

/**
 * 按工具种类声明「常见输出引脚」。
 * 这些输出都由执行器已有的 overlay/table 结果派生，无需修改任何执行器实现；
 * 未列出的工具只有主图像输出 'out'。
 */
const COMMON_OUTPUT_PORTS: Record<NodeKind, readonly PortDef[]> = {
  threshold: [],
  canny: [],
  morphology: [],
  filter: [],
  templateMatch: [COUNT_OUT, RECTS_OUT, TEXT_OUT],
  contour: [COUNT_OUT, TABLE_OUT, RECTS_OUT, TEXT_OUT],
  onnxDetect: [COUNT_OUT, RECTS_OUT, TEXT_OUT],
  onnxSegment: [COUNT_OUT, MASKS_OUT, TEXT_OUT],
  // 子图锚点（v1.5）：outputPortsFor 对 'subgraph' 提前返回，此条目仅为满足 Record 完整性
  subgraph: [],
};

/** 自定义引脚 → 统一 PortDef（labelKey 缺省，UI 直接显示用户输入）。 */
function customPortDef(port: CustomPort): PortDef {
  return {
    id: port.id,
    label: port.label,
    direction: port.direction,
    dataType: port.dataType,
    builtin: false,
  };
}

/** 节点的全部输入引脚：内建 + 用户自定义。 */
export function inputPortsFor(node: PipelineNode): PortDef[] {
  // 子图锚点（v1.5）：只有主图像口 in/out（子图内部结构对外不可见，锚点即「一个图像处理块」）
  if (node.kind === 'subgraph') {
    return [MAIN_IN];
  }
  const ports: PortDef[] = node.kind === 'templateMatch' ? [MAIN_IN, TEMPLATE_IN] : [MAIN_IN];
  for (const custom of node.customPorts ?? []) {
    if (custom.direction === 'in') {
      ports.push(customPortDef(custom));
    }
  }
  return ports;
}

/** 节点的全部输出引脚：主图像口 + 常见输出口 + 用户自定义。 */
export function outputPortsFor(node: PipelineNode): PortDef[] {
  // 子图锚点（v1.5）：只有主图像口 out（不派生数量/表格等常见输出）
  if (node.kind === 'subgraph') {
    return [MAIN_OUT];
  }
  const ports: PortDef[] = [MAIN_OUT, ...(COMMON_OUTPUT_PORTS[node.kind] ?? [])];
  for (const custom of node.customPorts ?? []) {
    if (custom.direction === 'out') {
      ports.push(customPortDef(custom));
    }
  }
  return ports;
}

/** 按方向与 id 精确查找引脚（画布 / 校验共用）。 */
export function findPort(node: PipelineNode, direction: 'in' | 'out', id: string): PortDef | undefined {
  const ports = direction === 'in' ? inputPortsFor(node) : outputPortsFor(node);
  return ports.find((port) => port.id === id);
}

/**
 * 连线类型兼容：同类型可直接连；'any' 为通配口，可与任意类型互连。
 * 图像引脚仍保持原语义：只有 image 与 image 互通（mask 不是图像 Mat，不隐式转换）。
 */
export function portsCompatible(source: PortDef, target: PortDef): boolean {
  return source.dataType === target.dataType || source.dataType === 'any' || target.dataType === 'any';
}

/** 引脚显示名：i18n key 优先，缺省回退默认中文 / 用户输入。 */
export function portLabel(port: PortDef, translate: (key: string) => string): string {
  if (port.labelKey === undefined) {
    return port.label;
  }
  const translated = translate(port.labelKey);
  return translated.length > 0 ? translated : port.label;
}

/** 从执行结果 / 运行态派生结果数量（引擎与画布共用口径）。 */
export function countFromOutput(overlay: PreviewPayload | undefined, table: readonly TableRow[] | undefined): number {
  if (overlay === undefined) {
    return table?.length ?? 0;
  }
  switch (overlay.kind) {
    case 'infer':
      return overlay.detections.length + overlay.masks.length;
    case 'contours':
      return overlay.contours.length;
    case 'template':
      return overlay.matches.length;
    default:
      return table?.length ?? 0;
  }
}

/** 从运行态派生结果数量（NodeCard 显示引脚值用）。 */
export function countFromRunState(state: NodeRunState | undefined): number | null {
  if (state === undefined || state.status !== 'ok') {
    return null;
  }
  return countFromOutput(state.overlay, state.table);
}

/** 从执行结果派生矩形框输出。 */
export function rectsFromOutput(overlay: PreviewPayload | undefined): RectShape[] {
  if (overlay === undefined) {
    return [];
  }
  switch (overlay.kind) {
    case 'infer':
      return overlay.detections.map((d) => d.box);
    case 'template':
      return overlay.matches.map((m) => m.rect);
    case 'contours':
      return overlay.contours.map((c) => c.bbox);
    default:
      return [];
  }
}

/** 从执行结果派生分割掩码输出。 */
export function masksFromOutput(overlay: PreviewPayload | undefined): SegMask[] {
  return overlay?.kind === 'infer' ? overlay.masks : [];
}
