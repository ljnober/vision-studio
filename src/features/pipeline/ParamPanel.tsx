/**
 * ParamPanel —— 节点参数面板（T09 面板层；v1.2 i18n 平行字典）。
 *
 * 设计红线：**完全由 ParamSchema 驱动，零硬编码**。
 * - 字段来源：`getTool(node.kind).paramSchema`（@domain/tools 注册表）；
 * - 控件映射：number→TextField(number) / slider→Slider / select→TextField(select)
 *   / switch→Switch / text→TextField / labels→字符串数组编辑器 / model→模型下拉；
 * - 取值与写回：普通字段经 `updateNodeParams(id, patch)` 写回 node.params；
 *   model 字段的值存于 PipelineNode.modelId，经 `setNodeModel(id, modelId)` 写回，
 *   不进入 params（与 createDefaultParams 跳过 default===null 的约定一致）；
 * - 模型下拉数据源：`listModels(currentProjectId)`（@persistence 公开 API，
 *   本仓库暂无 model store，故走持久层 barrel）。
 *
 * i18n（02 §2.7 平行字典）：字段 label/help 与 select 选项 label 经 toolText
 * 按 `tools.{kind}.params.{key}.label|help|options.{value}` 解析，
 * 缺失回退 schema 原中文；面板整体文案（参数/空态/上传等）走 useTranslation。
 *
 * 组件零 IndexedDB 直触：除上述模型列表读取外，状态一律经 usePipelineStore。
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import {
  Box,
  Button,
  Chip,
  Divider,
  FormControlLabel,
  IconButton,
  LinearProgress,
  ListSubheader,
  MenuItem,
  Slider,
  Stack,
  Switch,
  TextField,
  Tooltip,
  Typography,
} from '@mui/material';
import AddOutlined from '@mui/icons-material/AddOutlined';
import CheckCircleOutlineOutlined from '@mui/icons-material/CheckCircleOutlineOutlined';
import CloudDownloadOutlined from '@mui/icons-material/CloudDownloadOutlined';
import DeleteOutlineOutlined from '@mui/icons-material/DeleteOutlineOutlined';
import TuneOutlined from '@mui/icons-material/TuneOutlined';
import UploadFileOutlined from '@mui/icons-material/UploadFileOutlined';
import { useShallow } from 'zustand/react/shallow';
import { listBuiltinModels, listModels, saveModel } from '@persistence';
import { getTool } from '@domain/tools';
import {
  BUILTIN_MODELS,
  findBuiltinModel,
} from '@domain/models/builtinModels';
import type { BuiltinModelSpec } from '@domain/models/builtinModels';
import { ensureBuiltinModel } from '@domain/models/downloadBuiltinModel';
import EmptyState from '@shared/components/EmptyState';
import { MODEL_EXTENSION } from '@shared/constants';
import { MESSAGES } from '@shared/constants/messages';
import { toAppError } from '@shared/errors';
import { useUiStore } from '@shared/stores/uiStore';
import { toolText, useTranslation } from '@shared/i18n';
import { formatBytes } from '@shared/utils/format';
import type { ParamField } from '@shared/contracts/executor';
import type { ModelMeta, NodeParams, ParamValue, PipelineNode } from '@shared/types';
import { usePipelineStore } from './usePipelineStore';
import { nodeTitle } from './nodeTitle';
import PortsEditor from './PortsEditor';
import { useProjectStore } from '../projects/useProjectStore';

/** 数值输入的兜底值（params 缺字段或类型不符时）。 */
const NUMERIC_FALLBACK = 0;

/** 标签数组编辑器中单行的最大长度（防止误输入超长文本）。 */
const LABEL_MAX_LENGTH = 64;

/** labels 编辑器稳定行 id 的模块级递增计数器（仅作 React key，不进入持久化）。 */
let labelRowSeq = 0;

/** 生成一个稳定行 id。 */
function nextLabelRowId(): number {
  labelRowSeq += 1;
  return labelRowSeq;
}

/** 模型下拉中「未绑定模型」的哨兵值（与真实模型 id 不冲突）。 */
const MODEL_NONE_VALUE = '__none__';

/**
 * 读取节点某个字段的当前值（按 schema 类型做类型收敛）。
 * - 缺省取 schema.default；model 类型不在 params 中，返回 undefined。
 */
function readFieldValue(node: PipelineNode, field: ParamField): ParamValue | undefined {
  if (field.type === 'model') {
    return undefined;
  }
  const raw = node.params[field.key];
  switch (field.type) {
    case 'number':
    case 'slider':
      return typeof raw === 'number' && Number.isFinite(raw) ? raw : numericDefault(field);
    case 'switch':
      return typeof raw === 'boolean' ? raw : field.default === true;
    case 'select':
    case 'text':
      return typeof raw === 'string' ? raw : typeof field.default === 'string' ? field.default : '';
    case 'labels':
      if (Array.isArray(raw)) {
        return raw.filter((x): x is string => typeof x === 'string');
      }
      return Array.isArray(field.default) ? field.default.filter((x): x is string => typeof x === 'string') : [];
    default:
      return undefined;
  }
}

/** slider/number 字段的默认值（缺省 0）。 */
function numericDefault(field: ParamField): number {
  return typeof field.default === 'number' ? field.default : NUMERIC_FALLBACK;
}

/** 数值收敛到 schema 声明的 [min,max] 区间内。 */
function clampNumber(value: number, field: ParamField): number {
  let out = value;
  if (typeof field.min === 'number' && out < field.min) {
    out = field.min;
  }
  if (typeof field.max === 'number' && out > field.max) {
    out = field.max;
  }
  return out;
}

/**
 * 标签数组编辑器的单行值规范化（去首尾空白，超长截断）。
 * 在 labels 字段失焦时调用：把「  目标  」收敛为「目标」，
 * 避免引擎侧拿到带空格的类别名导致检测标签显示异常。
 */
function normalizeLabel(text: string): string {
  const trimmed = text.trim();
  return trimmed.length > LABEL_MAX_LENGTH ? trimmed.slice(0, LABEL_MAX_LENGTH) : trimmed;
}

/**
 * 字段帮助文案（缺省不渲染）。
 * help 走平行字典解析（缺失回退 schema 原文）；解析后为空不渲染该行。
 */
function HelpText({ kind, field }: { kind: string; field: ParamField }): JSX.Element | null {
  const raw = field.help ?? '';
  const help = raw.length > 0 ? toolText(kind, `params.${field.key}.help`, raw) : '';
  if (help.length === 0) {
    return null;
  }
  return (
    <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 0.25 }}>
      {help}
    </Typography>
  );
}

/** 字段外层容器（标签 + 控件 + 说明）。 */
function FieldShell({
  kind,
  field,
  children,
}: {
  kind: string;
  field: ParamField;
  children: ReactNode;
}): JSX.Element {
  return (
    <Box sx={{ mb: 2 }}>
      <Typography variant="subtitle2" sx={{ mb: 0.5 }}>
        {toolText(kind, `params.${field.key}.label`, field.label)}
      </Typography>
      {children}
      <HelpText kind={kind} field={field} />
    </Box>
  );
}

/**
 * 标签数组编辑器：逐行 TextField + 删除按钮 + 追加按钮。
 * 值始终为 string[]（写回 params 时深拷贝，避免共享可变引用）。
 */
function LabelsEditor({
  value,
  onChange,
}: {
  value: string[];
  onChange: (next: string[]) => void;
}): JSX.Element {
  const { t } = useTranslation();
  // 稳定行 id：与数组下标解耦。删除/空项移除时同步移除对应 id，
  // 其余行沿用原 id，避免 React 复用错行输入框导致串值/失焦。
  const rowIdsRef = useRef<number[]>([]);
  while (rowIdsRef.current.length < value.length) {
    rowIdsRef.current.push(nextLabelRowId());
  }
  if (rowIdsRef.current.length > value.length) {
    rowIdsRef.current.length = value.length;
  }

  /** 删除指定行：同步移除该行 id，保持剩余行的 key 稳定。 */
  const removeRow = (index: number): void => {
    rowIdsRef.current.splice(index, 1);
    onChange(value.filter((_, i) => i !== index));
  };

  return (
    <Stack spacing={0.5}>
      {value.map((item, index) => (
        <Stack key={rowIdsRef.current[index] as number} direction="row" spacing={0.5} alignItems="center">
          <TextField
            size="small"
            fullWidth
            value={item}
            placeholder={t('pipeline.labelPlaceholder', { index: index + 1 })}
            inputProps={{ maxLength: LABEL_MAX_LENGTH }}
            onChange={(e) => {
              const next = [...value];
              next[index] = e.target.value;
              onChange(next);
            }}
            onBlur={() => {
              // 失焦时收敛为规范值（去首尾空白）；空项直接移除
              const trimmed = normalizeLabel(value[index] ?? '');
              if (trimmed === '') {
                removeRow(index);
                return;
              }
              if (trimmed !== value[index]) {
                const next = [...value];
                next[index] = trimmed;
                onChange(next);
              }
            }}
          />
          <Tooltip title={t('pipeline.deleteLabelRow')}>
            <span>
              <IconButton size="small" aria-label={t('pipeline.deleteLabelRow')} onClick={() => removeRow(index)}>
                <DeleteOutlineOutlined fontSize="small" />
              </IconButton>
            </span>
          </Tooltip>
        </Stack>
      ))}
      <Button
        size="small"
        startIcon={<AddOutlined />}
        onClick={() => {
          rowIdsRef.current.push(nextLabelRowId());
          onChange([...value, '']);
        }}
      >
        {t('pipeline.addLabelRow')}
      </Button>
    </Stack>
  );
}

/**
 * ParamPanel：右侧参数面板（受控于 pipelineStore 的 selectedNodeId）。
 * 未选中节点时展示引导空态；选中节点时按 paramSchema 逐字段渲染。
 */
export default function ParamPanel(): JSX.Element {
  const { selectedNodeId, nodes } = usePipelineStore(
    useShallow((s) => ({ selectedNodeId: s.selectedNodeId, nodes: s.nodes })),
  );
  const updateNodeParams = usePipelineStore((s) => s.updateNodeParams);
  const setNodeModel = usePipelineStore((s) => s.setNodeModel);
  const currentProjectId = useProjectStore((s) => s.currentId);
  const { t } = useTranslation();

  const [models, setModels] = useState<ModelMeta[]>([]);
  /** 已下载的内置模型元数据（id → meta），用于下拉框「已下载」标注。 */
  const [builtinMetas, setBuiltinMetas] = useState<Record<string, ModelMeta>>({});
  /** 当前内置模型下载：{ id, fraction }；null 表示无下载进行中。 */
  const [downloading, setDownloading] = useState<{ id: string; fraction: number } | null>(null);
  /** 模型上传中（禁用上传按钮，避免重复提交）。 */
  const [uploading, setUploading] = useState(false);
  /** 隐藏的文件选择 input ref（由「上传 .onnx 模型」按钮触发）。 */
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  /** 当前下载取消器（组件卸载/切换节点时 abort，避免旧回调写回）。 */
  const downloadAbortRef = useRef<AbortController | null>(null);

  const node = useMemo(
    () => nodes.find((n) => n.id === selectedNodeId) ?? null,
    [nodes, selectedNodeId],
  );

  // 工具块元信息（未注册时降级为 null，面板展示错误提示而非崩溃）
  const schema = useMemo<readonly ParamField[] | null>(() => {
    if (node === null) {
      return null;
    }
    try {
      return getTool(node.kind).paramSchema;
    } catch {
      return null;
    }
  }, [node]);

  // 项目模型列表：随当前项目切换重新拉取（@persistence 公开 API）
  // 失败必须上报：静默降级为「无模型」会让用户误以为项目里没有模型，
  // 而非拉取失败，故经 toAppError 归一化后 toast。
  useEffect(() => {
    let cancelled = false;
    if (currentProjectId === null) {
      setModels([]);
      return () => {
        cancelled = true;
      };
    }
    void listModels(currentProjectId)
      .then((list) => {
        if (!cancelled) {
          setModels(list);
        }
      })
      .catch((error: unknown) => {
        if (!cancelled) {
          setModels([]);
          useUiStore.getState().toast(toAppError(error).message, 'error');
        }
      });
    return () => {
      cancelled = true;
    };
  }, [currentProjectId]);

  // 内置模型下载状态：首次挂载与每次项目切换后刷新（全局缓存不随项目变化）。
  useEffect(() => {
    let cancelled = false;
    void listBuiltinModels()
      .then((list) => {
        if (!cancelled) {
          setBuiltinMetas(Object.fromEntries(list.map((m) => [m.id, m])));
        }
      })
      .catch((error: unknown) => {
        if (!cancelled) {
          useUiStore.getState().toast(toAppError(error).message, 'error');
        }
      });
    return () => {
      cancelled = true;
    };
  }, [currentProjectId]);

  // 卸载/切换节点：中断进行中的下载，避免旧回调写回新节点
  useEffect(() => () => {
    downloadAbortRef.current?.abort();
    downloadAbortRef.current = null;
  }, [selectedNodeId]);

  /* —— 未选中节点：引导空态 —— */
  if (node === null) {
    return (
      <Box
        sx={{
          width: 300,
          flexShrink: 0,
          borderLeft: 1,
          borderColor: 'divider',
          overflowY: 'auto',
          display: 'flex',
          alignItems: 'center',
        }}
      >
        <EmptyState
          icon={TuneOutlined}
          title={MESSAGES.GRAPH_NO_NODE_SELECTED}
          description={MESSAGES.GRAPH_NO_NODE_SELECTED_DESCRIPTION}
        />
      </Box>
    );
  }

  /** 写回普通字段（params）。 */
  const patchParam = (key: string, value: ParamValue): void => {
    const patch: NodeParams = { [key]: value };
    updateNodeParams(node.id, patch);
  };

  /**
   * 选择内置模型：已缓存 → 直接绑定；未缓存 → 下载（流式进度/可取消）→ 入库 → 绑定。
   * 绑定同时按目录自动设置输入尺寸与 classLabels，确保检测后处理按精确列数识别布局。
   */
  const handleSelectBuiltin = (spec: BuiltinModelSpec): void => {
    if (downloadAbortRef.current !== null) {
      return; // 已有下载进行中，忽略重复点击
    }
    const apply = (meta: ModelMeta): void => {
      setBuiltinMetas((prev) => ({ ...prev, [meta.id]: meta }));
      setDownloading(null);
      setNodeModel(node.id, meta.id);
      updateNodeParams(node.id, {
        inputWidth: spec.inputWidth,
        inputHeight: spec.inputHeight,
        classLabels: [...spec.classLabels],
      });
      useUiStore.getState().toast(t('pipeline.builtinBound'), 'success');
    };

    const cached = builtinMetas[spec.id];
    if (cached !== undefined) {
      apply(cached);
      return;
    }

    const controller = new AbortController();
    downloadAbortRef.current = controller;
    setDownloading({ id: spec.id, fraction: 0 });
    void ensureBuiltinModel(spec, controller.signal, (fraction) => {
      if (!controller.signal.aborted) {
        setDownloading({ id: spec.id, fraction });
      }
    })
      .then((result) => {
        if (!controller.signal.aborted) {
          apply(result.meta);
        }
      })
      .catch((error: unknown) => {
        if (!controller.signal.aborted) {
          setDownloading(null);
          const appError = toAppError(error);
          useUiStore.getState().toast(
            t('pipeline.builtinDownloadFailed', { name: spec.name, reason: appError.message }),
            'error',
          );
        }
      })
      .finally(() => {
        if (downloadAbortRef.current === controller) {
          downloadAbortRef.current = null;
        }
      });
  };

  /** 下拉选择模型：区分内置 / 项目 / 未绑定三种来源。 */
  const handleModelChange = (value: string): void => {
    if (value === MODEL_NONE_VALUE) {
      setNodeModel(node.id, null);
      return;
    }
    const spec = findBuiltinModel(value);
    if (spec !== undefined) {
      handleSelectBuiltin(spec);
      return;
    }
    if (models.some((m) => m.id === value)) {
      setNodeModel(node.id, value);
      return;
    }
    // 越界兜底（R-13）：失效 id 不绑定，提示后回到未绑定
    useUiStore.getState().toast(t('pipeline.modelStale'), 'error');
  };

  /**
   * 上传 .onnx 模型到当前项目并绑定到本节点。
   * 校验与入库由 saveModel 负责（扩展名 / ≤500MB / 配额），错误经 toAppError → toast。
   */
  const handleUploadModel = async (file: File): Promise<void> => {
    if (currentProjectId === null) {
      useUiStore.getState().toast(MESSAGES.PROJECT_NOT_SELECTED, 'warning');
      return;
    }
    setUploading(true);
    try {
      const meta = await saveModel(currentProjectId, file);
      // 新模型置顶（listModels 按 createdAt 降序）
      setModels((prev) => [meta, ...prev]);
      // 上传后自动绑定到当前节点（架构时序图：saveModel → 绑定 PipelineNode.modelId）
      setNodeModel(node.id, meta.id);
      useUiStore.getState().toast(MESSAGES.MODEL_SAVED, 'success');
    } catch (error) {
      useUiStore.getState().toast(toAppError(error).message, 'error');
    } finally {
      setUploading(false);
    }
  };

  /** 渲染单个字段控件（select 选项 label 按平行字典 value 寻址，value 冻结不变）。 */
  const renderField = (field: ParamField): JSX.Element => {
    switch (field.type) {
      case 'number': {
        const value = readFieldValue(node, field);
        const num = typeof value === 'number' ? value : numericDefault(field);
        return (
          <FieldShell kind={node.kind} field={field}>
            <TextField
              size="small"
              fullWidth
              type="number"
              value={Number.isFinite(num) ? num : NUMERIC_FALLBACK}
              inputProps={{
                min: field.min,
                max: field.max,
                step: field.step,
              }}
              onChange={(e) => {
                const parsed = Number(e.target.value);
                if (!Number.isFinite(parsed)) {
                  return; // 输入中态（空串/非法字符）不写回
                }
                patchParam(field.key, clampNumber(parsed, field));
              }}
            />
          </FieldShell>
        );
      }
      case 'slider': {
        const value = readFieldValue(node, field);
        const num = typeof value === 'number' ? value : numericDefault(field);
        const min = field.min ?? 0;
        const max = field.max ?? 100;
        const step = field.step ?? 1;
        return (
          <FieldShell kind={node.kind} field={field}>
            <Stack direction="row" spacing={1} alignItems="center">
              <Slider
                size="small"
                sx={{ flex: 1 }}
                min={min}
                max={max}
                step={step}
                value={clampNumber(num, field)}
                valueLabelDisplay="auto"
                onChange={(_e, v) => {
                  patchParam(field.key, clampNumber(Array.isArray(v) ? (v[0] ?? min) : v, field));
                }}
              />
              <Typography variant="caption" sx={{ minWidth: 42, textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>
                {num}
              </Typography>
            </Stack>
          </FieldShell>
        );
      }
      case 'select': {
        const value = readFieldValue(node, field);
        const current = typeof value === 'string' ? value : '';
        return (
          <FieldShell kind={node.kind} field={field}>
            <TextField
              size="small"
              fullWidth
              select
              value={current}
              onChange={(e) => patchParam(field.key, e.target.value)}
            >
              {(field.options ?? []).map((opt) => (
                <MenuItem key={opt.value} value={opt.value}>
                  {toolText(node.kind, `params.${field.key}.options.${opt.value}`, opt.label)}
                </MenuItem>
              ))}
            </TextField>
          </FieldShell>
        );
      }
      case 'switch': {
        const value = readFieldValue(node, field);
        const on = value === true;
        return (
          <FieldShell kind={node.kind} field={field}>
            <FormControlLabel
              control={
                <Switch
                  size="small"
                  checked={on}
                  onChange={(e) => patchParam(field.key, e.target.checked)}
                />
              }
              label={on ? t('common.on') : t('common.off')}
            />
          </FieldShell>
        );
      }
      case 'text': {
        const value = readFieldValue(node, field);
        const current = typeof value === 'string' ? value : '';
        return (
          <FieldShell kind={node.kind} field={field}>
            <TextField
              size="small"
              fullWidth
              value={current}
              onChange={(e) => patchParam(field.key, e.target.value)}
            />
          </FieldShell>
        );
      }
      case 'labels': {
        const value = readFieldValue(node, field);
        const list = Array.isArray(value) ? value : [];
        return (
          <FieldShell kind={node.kind} field={field}>
            <LabelsEditor value={list} onChange={(next) => patchParam(field.key, [...next])} />
          </FieldShell>
        );
      }
      case 'model': {
        // 用哨兵值表达「未绑定」（MUI Select 对空串值兼容性不佳）。
        // modelId 指向已删除模型时不在 options 内，回落到哨兵值，避免越界空白项（R-13）。
        const bound =
          node.modelId !== undefined &&
          (models.some((m) => m.id === node.modelId) || builtinMetas[node.modelId] !== undefined)
            ? node.modelId
            : MODEL_NONE_VALUE;
        /** 当前工具块任务类型：内置模型按任务过滤，避免检测节点绑定分割模型。 */
        const task = node.kind === 'onnxSegment' ? 'segment' : 'detect';
        const visibleBuiltins = BUILTIN_MODELS.filter((spec) => spec.task === task);
        return (
          <FieldShell kind={node.kind} field={field}>
            <TextField
              size="small"
              fullWidth
              select
              value={bound}
              onChange={(e) => handleModelChange(e.target.value)}
              inputProps={{ 'data-testid': 'model-select' }}
            >
              <MenuItem value={MODEL_NONE_VALUE}>
                <em>{MESSAGES.GRAPH_MODEL_UNBOUND}</em>
              </MenuItem>
              <ListSubheader sx={{ lineHeight: '32px', fontSize: 12 }}>
                {t('pipeline.builtinSection')}
              </ListSubheader>
              {visibleBuiltins.map((spec) => {
                const isDownloaded = builtinMetas[spec.id] !== undefined;
                const isDownloading = downloading !== null && downloading.id === spec.id;
                return (
                  <MenuItem
                    key={spec.id}
                    value={spec.id}
                    disabled={downloading !== null && !isDownloading}
                    sx={{ display: 'block', py: 0.75 }}
                  >
                    <Stack direction="row" spacing={0.75} alignItems="center">
                      <CloudDownloadOutlined fontSize="small" color={isDownloaded ? 'success' : 'action'} />
                      <Box sx={{ flex: 1, minWidth: 0 }}>
                        <Typography variant="body2" noWrap>
                          {spec.name}
                        </Typography>
                        <Typography variant="caption" color="text.secondary" display="block" noWrap>
                          {spec.description} · {formatBytes(spec.sizeBytes)}
                        </Typography>
                        {isDownloading && (
                          <LinearProgress
                            variant="determinate"
                            value={Math.round(downloading.fraction * 100)}
                            sx={{ mt: 0.5 }}
                          />
                        )}
                      </Box>
                      <Chip
                        size="small"
                        icon={isDownloaded ? <CheckCircleOutlineOutlined /> : undefined}
                        label={
                          isDownloading
                            ? t('pipeline.builtinDownloading', {
                                percent: Math.round(downloading.fraction * 100),
                              })
                            : isDownloaded
                              ? t('pipeline.builtinDownloaded')
                              : t('pipeline.builtinNotDownloaded')
                        }
                        color={isDownloaded ? 'success' : isDownloading ? 'info' : 'default'}
                        variant="outlined"
                      />
                    </Stack>
                  </MenuItem>
                );
              })}
              <ListSubheader sx={{ lineHeight: '32px', fontSize: 12 }}>
                {t('pipeline.localSection')}
              </ListSubheader>
              {models.map((m) => (
                <MenuItem
                  key={m.id}
                  value={m.id}
                  disabled={downloading !== null}
                >
                  {m.fileName}
                </MenuItem>
              ))}
            </TextField>
            <Typography variant="caption" color="text.disabled" sx={{ display: 'block', mt: 0.25 }}>
              {t('pipeline.builtinHint')}
            </Typography>
            {models.length === 0 && (
              <Typography variant="caption" color="text.disabled" sx={{ display: 'block', mt: 0.25 }}>
                {MESSAGES.GRAPH_NO_MODEL_AVAILABLE}
              </Typography>
            )}
            {/* 上传入口（架构 2.6 时序图：节点面板选择「模型」→ 上传本机 .onnx → saveModel → 绑定 modelId） */}
            <Stack spacing={0.5} sx={{ mt: 1 }}>
              <Button
                size="small"
                variant="outlined"
                startIcon={<UploadFileOutlined />}
                disabled={currentProjectId === null || uploading || downloading !== null}
                onClick={() => fileInputRef.current?.click()}
              >
                {uploading ? MESSAGES.GRAPH_MODEL_UPLOADING : MESSAGES.GRAPH_MODEL_UPLOAD}
              </Button>
              <Typography variant="caption" color="text.disabled">
                {MESSAGES.GRAPH_MODEL_UPLOAD_HINT}
              </Typography>
              <input
                ref={fileInputRef}
                type="file"
                accept={MODEL_EXTENSION}
                style={{ display: 'none' }}
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  // 重置 value，保证同一文件二次选择也能触发 change
                  e.target.value = '';
                  if (file !== undefined) {
                    void handleUploadModel(file);
                  }
                }}
              />
            </Stack>
          </FieldShell>
        );
      }
      default:
        return <Box key={field.key} />;
    }
  };

  return (
    <Box
      sx={{
        width: 300,
        flexShrink: 0,
        borderLeft: 1,
        borderColor: 'divider',
        overflowY: 'auto',
        px: 1.5,
        py: 1.5,
        boxSizing: 'border-box',
      }}
    >
      <Typography variant="subtitle2" sx={{ mb: 0.5 }}>
        {nodeTitle(node)}
      </Typography>
      <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mb: 1 }}>
        {t('common.parameters')}
      </Typography>
      <Divider sx={{ mb: 1.5 }} />
      {schema === null ? (
        <Typography variant="body2" color="error">
          {MESSAGES.GRAPH_TOOL_NOT_REGISTERED}
        </Typography>
      ) : (
        <>
          {schema.map((field) => <Box key={field.key}>{renderField(field)}</Box>)}
          <PortsEditor node={node} />
        </>
      )}
    </Box>
  );
}
