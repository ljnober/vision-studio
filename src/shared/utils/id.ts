/**
 * ID / 时间戳生成工具（★ 冻结约定 D7）：
 * 所有 ID 由 nanoid(12) 生成；所有时间戳为 ISO 8601 UTC 字符串。
 */
import { nanoid } from 'nanoid';

/** 生成 12 位 nanoid ID（全站唯一 ID 来源，禁止别处自行调用 nanoid）。 */
export function newId(): string {
  return nanoid(12);
}

/** 生成 Worker 请求 ID（requestId 复用同一 ID 机制，12 位）。 */
export function newRequestId(): string {
  return nanoid(12);
}

/** 当前时间的 ISO 8601 UTC 字符串（如 2026-12-02T08:00:00.000Z）。 */
export function nowIso(): string {
  return new Date().toISOString();
}

/** 指定时间的 ISO 8601 UTC 字符串（导出场景回填用）。 */
export function toIso(date: Date): string {
  return date.toISOString();
}
