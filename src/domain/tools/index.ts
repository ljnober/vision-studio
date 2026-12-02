/**
 * 领域工具块公共出口（T06/T07 聚合）。
 *
 * - 六个传统执行器（T06）在此 import 并逐个 registerTool（模块加载即注册，
 *   T08 worker 单例只需 `import '@domain/tools'` 一行完成全部装配）；
 * - DL 执行器（T07）自带 export，但注册责任同样收敛到本 barrel（重复注册
 *   会抛 AppError，幂等开关见 registerAllTools）；
 * - listTools 展示顺序 = 本文件注册顺序（传统在前、DL 在后，工具面板布局契约）。
 */
import { registerTool } from './registry';
import { threshold } from './threshold';
import { canny } from './canny';
import { morphology } from './morphology';
import { filter } from './filter';
import { templateMatch } from './templateMatch';
import { contour } from './contour';
import { onnxDetect } from './onnxDetect';
import { onnxSegment } from './onnxSegment';

/** 模块级防重复注册哨兵（HMR/多次 import 场景幂等）。 */
let registered = false;

/**
 * 注册全部工具块执行器（幂等；T08 worker 与工具面板各调用一次即可）。
 */
export function registerAllTools(): void {
  if (registered) {
    return;
  }
  registerTool(threshold);
  registerTool(canny);
  registerTool(morphology);
  registerTool(filter);
  registerTool(templateMatch);
  registerTool(contour);
  registerTool(onnxDetect);
  registerTool(onnxSegment);
  registered = true;
}

/* —— 副作用注册：import 本模块即完成装配（含 HMR 场景的幂等保护） —— */
registerAllTools();

/* —— 再导出：执行器与注册表函数（单出口引用，避免深链 import） —— */
export { threshold, canny, morphology, filter, templateMatch, contour, onnxDetect, onnxSegment };
export { registerTool, getTool, listTools, createDefaultParams } from './registry';
