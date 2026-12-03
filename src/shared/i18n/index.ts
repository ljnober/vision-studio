/**
 * i18n 运行时（02-ux-i18n-spec.md §2.4 / §2.8）。
 * 轻量自研：扁平 key + {param} 插值，双语言全量静态打包（模块加载即 flatten，无懒加载）。
 *
 * 依赖方向约束（防循环）：
 * - settingsStore → 仅允许 import 本模块的 types（类型，编译期擦除）；
 * - 本模块 → settingsStore（运行时读 locale）✅；
 * - domain/** → 本模块 ❌（domain 层保持零 UI 依赖）。
 */
import { useCallback, useMemo } from 'react';
import { useSettingsStore } from '@shared/stores/settingsStore';
import { zhCN } from './locales/zh-CN';
import { enUS } from './locales/en-US';
import type { Locale, MessageKey, TranslationParams } from './types';

/** 启动时一次性扁平化（非懒加载）；产出 'module.key' 点路径 → 文案 的映射。 */
function flatten(node: object, prefix = ''): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(node)) {
    const path = prefix ? `${prefix}.${k}` : k;
    if (typeof v === 'string') {
      out[path] = v;
    } else {
      Object.assign(out, flatten(v, path));
    }
  }
  return out;
}

/** 扁平化结果（模块加载即完成，开销可忽略）。 */
const FLAT: Record<Locale, Record<string, string>> = {
  'zh-CN': flatten(zhCN),
  'en-US': flatten(enUS),
};

/** 插值占位符正则（{paramName} 小驼峰）。 */
const PARAM_RE = /\{(\w+)\}/g;

/** 插值替换：缺参原样保留占位符。 */
function interpolate(raw: string, params?: TranslationParams): string {
  if (params === undefined) {
    return raw;
  }
  return raw.replace(PARAM_RE, (_, p) => String(params[p] ?? `{${p}}`));
}

/**
 * 纯翻译函数：locale 缺 key 回退 zh-CN；两者皆缺返回 key 本身 + DEV 控制台告警（不白屏）。
 */
export function translate(locale: Locale, key: MessageKey, params?: TranslationParams): string {
  const raw = FLAT[locale][key] ?? FLAT['zh-CN'][key];
  if (raw === undefined) {
    if (import.meta.env.DEV) {
      console.warn(`[i18n] 缺失文案 key: ${key}`);
    }
    return key;
  }
  return interpolate(raw, params);
}

/**
 * 非 React 环境入口（store action / 错误构造 / 纯函数渲染）：
 * 调用时刻解析当前语言，切换语言后新产生的 toast/错误即为新语言。
 */
export function t(key: MessageKey, params?: TranslationParams): string {
  return translate(useSettingsStore.getState().locale, key, params);
}

/** useTranslation 返回签名（locale 供双语 tooltip 等场景使用）。 */
export interface Translation {
  t: (key: MessageKey, params?: TranslationParams) => string;
  locale: Locale;
}

/**
 * React 组件入口：订阅 settingsStore 的 locale 切片，
 * 语言切换 → zustand 通知 → 所有调用组件同步重渲染。
 * 任何渲染文案的组件必须调用本 hook（哪怕只用 t），这是唯一的订阅途径。
 */
export function useTranslation(): Translation {
  const locale = useSettingsStore((s) => s.locale);
  const tf = useCallback(
    (key: MessageKey, params?: TranslationParams) => translate(locale, key, params),
    [locale],
  );
  return useMemo(() => ({ t: tf, locale }), [tf, locale]);
}

/**
 * 工具块文案解析（tools.{kind}.{path} 平行字典，02 规范 §2.8）：
 * key 动态拼接不走 MessageKey 强类型；
 * 回退链：当前语言 → zh-CN → fallback（= schema 原中文），字典缺项永不白屏。
 */
export function toolText(kind: string, path: string, fallback: string, params?: TranslationParams): string {
  const locale = useSettingsStore.getState().locale;
  const key = `tools.${kind}.${path}`;
  const raw = FLAT[locale][key] ?? FLAT['zh-CN'][key];
  if (raw === undefined) {
    return fallback;
  }
  return interpolate(raw, params);
}

/**
 * toolText 的 React 版：订阅 locale（语言切换时工具面板/参数面板同步刷新）。
 */
export function useToolText(): (kind: string, path: string, fallback: string) => string {
  const locale = useSettingsStore((s) => s.locale);
  return useCallback(
    (kind: string, path: string, fallback: string) => {
      const key = `tools.${kind}.${path}`;
      const raw = FLAT[locale][key] ?? FLAT['zh-CN'][key];
      return raw ?? fallback;
    },
    [locale],
  );
}

/**
 * 语言菜单元数据：nativeName 永远以该语言自身书写（不翻译），保证误切语言后可自救。
 */
export const LOCALES = [
  { code: 'zh-CN', nativeName: '简体中文' },
  { code: 'en-US', nativeName: 'English' },
] as const satisfies readonly { code: Locale; nativeName: string }[];

export type { Locale, ThemeMode, MessageKey, TranslationParams } from './types';
