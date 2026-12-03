/**
 * vsPalette —— 由 tokens.ts 派生 MUI palette（01-visual-design-spec.md §3.3/§3.4）。
 * 本文件同时承载 palette.vs 扩展槽的 module augmentation（画布 token 的类型化出口）：
 * 组件经 useTheme().palette.vs.* 取当前模式下的具体 hex（SVG 属性位专用路径）。
 */
import type { Palette, PaletteOptions } from '@mui/material/styles';
import { TOKENS, type VsMode } from './tokens';

/* ── module augmentation：palette.vs 扩展槽（01 §3.3） ─────────────── */

/** 画布 token 的类型化视图（FlowCanvas / NodeCard / MiniMap 等消费）。 */
export interface VsCanvasColors {
  canvasBg: string;
  canvasGrid: string;
  edge: string;
  edgeSelected: string;
  handleBg: string;
  handleBorder: string;
  nodeBg: string;
  nodeTitlebar: string;
  nodeBorder: string;
  nodeBorderSelected: string;
  nodeRing: string;
  minimapBg: string;
  minimapMask: string;
  minimapNode: Record<'idle' | 'running' | 'ok' | 'error' | 'cancelled', string>;
  controlsBg: string;
  controlsBorder: string;
  controlsIcon: string;
  shadow1: string;
  shadow2: string;
  shadow3: string;
}

declare module '@mui/material/styles' {
  interface Palette {
    /** VisionStudio 画布/阴影扩展槽（token 单一来源，具体 hex 值）。 */
    vs: VsCanvasColors;
  }
  interface PaletteOptions {
    /** VisionStudio 画布/阴影扩展槽（token 单一来源，具体 hex 值）。 */
    vs?: VsCanvasColors;
  }
}

/** token 键 → minimap 状态色的后缀映射。 */
const MINIMAP_STATUS_KEYS: Record<keyof VsCanvasColors['minimapNode'], string> = {
  idle: 'minimap-node-idle',
  running: 'minimap-node-running',
  ok: 'minimap-node-ok',
  error: 'minimap-node-error',
  cancelled: 'minimap-node-cancelled',
};

/**
 * 派生指定模式的 MUI palette（含 vs 扩展槽）。
 * 映射关系按 01 §3.4：primary/error/warning/success/info 槽位 ← 同名 token；
 * *.dark 槽位填 `-strong`（明色 hover 用深变体）；*.light 填 tint-text 同值。
 */
export function vsPalette(mode: VsMode): PaletteOptions {
  const tk = TOKENS[mode];
  return {
    mode,
    primary: {
      main: tk['primary'],
      light: tk['primary-hover'],
      dark: tk['primary-active'],
      contrastText: tk['primary-contrast'],
    },
    secondary: {
      main: tk['secondary'],
      light: tk['secondary-light'],
      dark: tk['secondary-dark'],
      contrastText: tk['secondary-contrast'],
    },
    error: { main: tk['error'], light: tk['error-strong'], dark: tk['error-strong'] },
    warning: { main: tk['warning'], light: tk['warning-strong'], dark: tk['warning-strong'] },
    success: { main: tk['success'], light: tk['success-strong'], dark: tk['success-strong'] },
    info: { main: tk['info'], light: tk['info-strong'], dark: tk['info-strong'] },
    background: { default: tk['bg-default'], paper: tk['bg-paper'] },
    divider: tk['divider'],
    text: {
      primary: tk['text-primary'],
      secondary: tk['text-secondary'],
      disabled: tk['text-disabled'],
    },
    action: {
      hover: tk['bg-hover'],
      selected: tk['bg-selected'],
      disabled: tk['bg-hover'],
      disabledBackground: tk['bg-hover'],
    },
    vs: {
      canvasBg: tk['canvas-bg'],
      canvasGrid: tk['canvas-grid'],
      edge: tk['edge'],
      edgeSelected: tk['edge-selected'],
      handleBg: tk['handle-bg'],
      handleBorder: tk['handle-border'],
      nodeBg: tk['node-bg'],
      nodeTitlebar: tk['node-titlebar'],
      nodeBorder: tk['node-border'],
      nodeBorderSelected: tk['node-border-selected'],
      nodeRing: tk['node-ring'],
      minimapBg: tk['minimap-bg'],
      minimapMask: tk['minimap-mask'],
      minimapNode: {
        idle: tk[MINIMAP_STATUS_KEYS.idle],
        running: tk[MINIMAP_STATUS_KEYS.running],
        ok: tk[MINIMAP_STATUS_KEYS.ok],
        error: tk[MINIMAP_STATUS_KEYS.error],
        cancelled: tk[MINIMAP_STATUS_KEYS.cancelled],
      },
      controlsBg: tk['controls-bg'],
      controlsBorder: tk['controls-border'],
      controlsIcon: tk['controls-icon'],
      shadow1: tk['shadow-1'],
      shadow2: tk['shadow-2'],
      shadow3: tk['shadow-3'],
    },
  };
}

/** 类型辅助：完整 Palette（theme.palette）中的 vs 槽。 */
export type VsPaletteOf = Palette['vs'];
