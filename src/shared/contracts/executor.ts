/**
 * 工具块统一执行契约（★ 冻结，ARCHITECTURE.md 2.2 节）。
 * 全部工具块（6 传统 + 2 DL）实现统一 NodeExecutor；
 * 参数面板由 paramSchema 完全驱动，零硬编码。
 */
import type { CvMat, CvModule } from '@engine/cv/cvTypes';
import type { OrtSessionLike } from '@engine/dl/onnxRunner';
import type {
  ImageAssetMeta,
  NodeId,
  NodeKind,
  NodeParams,
  ParamValue,
  PortDataType,
  PreviewPayload,
  TableRow,
} from '../types';

/**
 * 非图像引脚数据（v1.4）：图像引脚仍走 CvMat（ctx.inputs / NodeResult.outputs），
 * number/text/table/rects/mask 等结构化引脚经本结构与引擎双向传递。
 */
export interface PortValue {
  port: string;
  type: PortDataType;
  value: unknown;
}

/** 参数面板字段声明（ParamPanel 完全由它驱动，零硬编码）。 */
export interface ParamField {
  key: string;
  /** 中文 */
  label: string;
  type: 'number' | 'slider' | 'select' | 'switch' | 'text' | 'labels' | 'model';
  /** 默认值；type==='model' 时为 null（model 由 PipelineNode.modelId 表达） */
  default: ParamValue | null;
  /** number/slider 用 */
  min?: number;
  max?: number;
  step?: number;
  /** select 用 */
  options?: readonly { label: string; value: string }[];
  /** 中文说明 */
  help?: string;
}

/** 工具块元信息（注册表展示用）。 */
export interface ToolMeta {
  kind: NodeKind;
  /** 中文显示名，如「阈值分割」 */
  title: string;
  category: 'traditional' | 'dl';
  /** 一句话中文说明 */
  description: string;
}

/** 执行上下文：引擎负责装配，执行器只读消费。 */
export interface ExecutionContext {
  nodeId: NodeId;
  /** 已应用默认值与用户修改后的参数 */
  params: NodeParams;
  /** 输入 Mat（引擎保证为独立副本，执行器可以在 run 内 delete 消耗它们） */
  inputs: readonly { port: string; mat: CvMat }[];
  /** 【v1.4】非图像输入引脚值；缺省表示上游只有图像输入（旧执行器无需感知） */
  values?: readonly PortValue[];
  /** 传统节点必注入；DL 节点为 null */
  cv: CvModule | null;
  /** DL 节点必注入（已加载的推理会话）；传统节点为 null */
  session: OrtSessionLike | null;
  /** DL 节点必注入：模型权重字节 */
  modelBytes: Uint8Array | null;
  /** 当前处理的图像元信息 */
  imageMeta: ImageAssetMeta;
  signal: AbortSignal;
  /** 0~1，可选上报 */
  onProgress?: (ratio: number) => void;
}

/** 执行结果：引擎负责释放 outputs 与生成预览。 */
export interface NodeResult {
  /** 必须全部为本次新分配的 Mat；键=输出端口 id（v1.4 允许自定义图像输出口，主口仍为 'out'） */
  outputs: readonly { port: string; mat: CvMat }[];
  /** 【v1.4】执行器显式产出的非图像引脚值；缺省时引擎从 overlay/table 自动派生常见输出 */
  values?: readonly PortValue[];
  overlay?: PreviewPayload;
  table?: TableRow[];
}

/** 所有工具块（传统 + DL）的统一实现契约。 */
export interface NodeExecutor {
  readonly meta: ToolMeta;
  readonly paramSchema: readonly ParamField[];
  run(ctx: ExecutionContext): Promise<NodeResult>;
}
