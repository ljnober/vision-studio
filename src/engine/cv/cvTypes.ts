/**
 * CvModule / CvMat 类型出入口（★ 冻结，ARCHITECTURE.md 2.4 节）。
 * 运行时 cv 命名空间来自 window.cv（public/vendor/opencv.js 注入）；
 * @techstark/opencv-js 仅作为 devDependency 取类型。
 */
export type CvModule = typeof import('@techstark/opencv-js');
export type CvMat = import('@techstark/opencv-js').Mat;
export type OrtSessionLike = import('onnxruntime-web').InferenceSession;
