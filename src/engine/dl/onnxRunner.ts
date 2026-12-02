/**
 * OnnxRunner 模块 —— 类型桩（T01）。
 * 冻结契约（shared/contracts/executor.ts、engine.ts）从本文件导入 OrtSessionLike；
 * cvTypes.ts 已承载其定义，此处为单一来源再导出。
 *
 * ⚠ T05 将在本文件内实现完整 OnnxRunner 类
 * （static create / backend / inputNames / run / release，见架构 2.5 节），
 * 本桩仅包含类型再导出，不含任何实现逻辑。
 */
import type { CvModule } from '../cv/cvTypes';

/** ORT 推理会话类型（onnxruntime-web InferenceSession）。 */
export type OrtSessionLike = import('onnxruntime-web').InferenceSession;

/** cv 模块再导出（方便契约侧统一从引擎层取类型）。 */
export type { CvModule };
