/**
 * OpenCV.js 环境声明补充（T04 使用）。
 * public/vendor/opencv.js（官方单文件构建）加载后向 window 挂载 cv 命名空间。
 * 类型与 @techstark/opencv-js 一致，运行时以 window.cv 为准。
 */
import type { CvModule } from '@engine/cv/cvTypes';

declare global {
  interface Window {
    /** OpenCV.js 全局命名空间（vendor/opencv.js 加载后注入）。 */
    cv: CvModule;
  }
}

export {};
