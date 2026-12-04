/**
 * PortsEditor —— 节点引脚编辑器（v1.4；参数面板的局部模块）。
 *
 * 职责：
 * - 只读展示工具自带的全部引脚（图像口 + 常见输出口），让用户看到可用连线端点；
 * - 为当前节点追加/删除自定义引脚（方向 + 数据类型），写回 PipelineNode.customPorts；
 * - 引脚 id 由 newId 生成并作为 React Flow Handle id / 边的端口引用，因此只增不改：
 *   名称是用户可见 label，删除时由 store 连带清理引用该端口的边。
 * - 输入引脚绑定参数（v1.4.1）：direction==='in' 且 dataType 为 number/text/any 时
 *   追加「绑定参数」下拉（可选'不绑定'）；候选 = getTool(node.kind).paramSchema 中
 *   type 为 number/slider/text 的字段（any 类型额外放开全部字段）。
 *   选择后写回 CustomPort.bindsParam，经 updateNodeCustomPorts 流程统一失效与落库；
 *   已绑定的引脚 Chip 上以「⇒ 参数名」徽标提示（纯文本，无新增图标依赖）。
 *
 * 红线：组件零 IndexedDB 直触；写回统一经 usePipelineStore.updateNodeCustomPorts
 * （模块级辅助函数，不向冻结契约追加 store 方法）。
 */
import { useMemo, useState } from 'react';
import {
  Box,
  Button,
  Chip,
  Divider,
  IconButton,
  MenuItem,
  Stack,
  TextField,
  Tooltip,
  Typography,
} from '@mui/material';
import AddOutlined from '@mui/icons-material/AddOutlined';
import DeleteOutlineOutlined from '@mui/icons-material/DeleteOutlineOutlined';
import {
  PORT_DATA_TYPES,
  PORT_TYPE_COLOR,
  inputPortsFor,
  outputPortsFor,
  portLabel,
} from '@shared/contracts/ports';
import { getTool } from '@domain/tools';
import { useTranslation } from '@shared/i18n';
import type { MessageKey } from '@shared/i18n';
import { useUiStore } from '@shared/stores/uiStore';
import { newId } from '@shared/utils/id';
import type { CustomPort, PipelineNode, PortDataType } from '@shared/types';
import type { ParamField } from '@shared/contracts/executor';
import { updateNodeCustomPorts } from './usePipelineStore';

/** 引脚名称最大长度（避免卡片标签溢出）。 */
const PORT_LABEL_MAX = 24;

/**
 * 可绑定参数的引脚数据类型（v1.4.1）：
 * number/text 引脚按字段类型精确匹配；any 通配引脚可绑定任意参数字段。
 * image / table / rects / mask 引脚不参与参数绑定（无对应 UI 入口，引擎侧同样拒绝）。
 */
const BINDABLE_PIN_TYPES: readonly PortDataType[] = ['number', 'text', 'any'];

/** 绑定候选的参数字段类型（number/slider/text 精确匹配；any 引脚放开全部字段）。 */
const BINDABLE_FIELD_TYPES: readonly ParamField['type'][] = ['number', 'slider', 'text'];

/** 绑定下拉的「不绑定」哨兵值（与参数字段 key 不冲突的私有约定）。 */
const BIND_NONE_VALUE = '__none__';

/** 绑定下拉 aria-label（同语言两处复用：inputProps 与测试定位）。 */
function bindAria(t: (key: MessageKey) => string): string {
  return t('pipeline.bindParamAria');
}

/**
 * 安全取工具块 paramSchema（未注册工具块降级为空表，编辑器其余功能不受影响）。
 * 与 ParamPanel 的防御口径一致：注册表异常不崩溃，只提示。
 */
function paramSchemaOf(node: PipelineNode): readonly ParamField[] {
  try {
    return getTool(node.kind).paramSchema;
  } catch {
    return [];
  }
}

/** 绑定候选参数字段（key + label）：按引脚 dataType 收敛可选字段集合。 */
function bindableFields(node: PipelineNode, dataType: PortDataType): ParamField[] {
  if (!BINDABLE_PIN_TYPES.includes(dataType)) {
    return [];
  }
  // model 字段永不进入候选：其值由 PipelineNode.modelId 表达（不进 params），
  // 绑定写入会破坏节点模型引用，any 引脚放开全部字段时也必须排除。
  return paramSchemaOf(node).filter(
    (field) =>
      field.type !== 'model' &&
      (dataType === 'any' || BINDABLE_FIELD_TYPES.includes(field.type)),
  );
}

/** 常见输出引脚编辑器。 */
export default function PortsEditor({ node }: { node: PipelineNode }): JSX.Element {
  const { t } = useTranslation();
  const [name, setName] = useState('');
  const [direction, setDirection] = useState<CustomPort['direction']>('out');
  const [dataType, setDataType] = useState<PortDataType>('number');

  const custom = useMemo(() => node.customPorts ?? [], [node.customPorts]);
  const builtin = useMemo(
    () => [...inputPortsFor(node), ...outputPortsFor(node)].filter((port) => port.builtin),
    [node],
  );
  const translatePort = (key: string): string => t(key as MessageKey);

  /** 添加自定义引脚：名称非空且不与内建/已有引脚重名；id 只生成一次，之后不再改。 */
  const handleAdd = (): void => {
    const label = name.trim().slice(0, PORT_LABEL_MAX);
    if (label.length === 0) {
      useUiStore.getState().toast(t('pipeline.portNameRequired'), 'warning');
      return;
    }
    if (
      builtin.some((port) => port.label === label) ||
      custom.some((port) => port.label === label)
    ) {
      useUiStore.getState().toast(t('pipeline.portNameDuplicate'), 'warning');
      return;
    }
    const port: CustomPort = { id: `c_${newId()}`, label, direction, dataType };
    updateNodeCustomPorts(node.id, [...custom, port]);
    setName('');
  };

  /**
   * 修改引脚绑定参数（v1.4.1）：'__none__' → 移除 bindsParam 字段（delete，
   * 避免持久化层残留空串语义）；其余 → 写回字段 key。整体走 updateNodeCustomPorts，
   * 由其统一清理失效边、递增代次并落库。
   */
  const handleBindChange = (portId: string, value: string): void => {
    const next = custom.map((port) => {
      if (port.id !== portId) {
        return port;
      }
      if (value === BIND_NONE_VALUE) {
        const { bindsParam: _removed, ...rest } = port;
        return rest as CustomPort;
      }
      return { ...port, bindsParam: value };
    });
    updateNodeCustomPorts(node.id, next);
  };

  return (
    <Box sx={{ mt: 2 }}>
      <Divider sx={{ mb: 1.5 }} />
      <Typography variant="subtitle2" sx={{ mb: 0.5 }}>
        {t('pipeline.builtinPortsTitle')}
      </Typography>
      <Stack direction="row" flexWrap="wrap" useFlexGap gap={0.5}>
        {builtin.map((port) => (
          <Tooltip key={port.id} title={t(`pipeline.portType.${port.dataType}` as MessageKey)}>
            <Chip
              size="small"
              variant="outlined"
              label={portLabel(port, translatePort)}
              sx={{ borderColor: PORT_TYPE_COLOR[port.dataType] }}
            />
          </Tooltip>
        ))}
      </Stack>

      <Typography variant="subtitle2" sx={{ mt: 2, mb: 0.25 }}>
        {t('pipeline.customPortsTitle')}
      </Typography>
      <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mb: 1 }}>
        {t('pipeline.customPortsHint')}
      </Typography>

      <Stack spacing={0.75}>
        {custom.map((port) => {
          const candidates = bindableFields(node, port.dataType);
          const boundLabel =
            port.bindsParam !== undefined
              ? (candidates.find((field) => field.key === port.bindsParam)?.label ??
                port.bindsParam)
              : null;
          return (
            <Stack key={port.id} spacing={0.5}>
              <Stack direction="row" spacing={0.5} alignItems="center">
                <Tooltip
                  title={
                    boundLabel !== null
                      ? `${t('pipeline.bindParamBoundPrefix')} ${boundLabel}`
                      : t(`pipeline.portType.${port.dataType}` as MessageKey)
                  }
                >
                  <Chip
                    size="small"
                    variant="outlined"
                    sx={{ borderColor: PORT_TYPE_COLOR[port.dataType], flex: 1, minWidth: 0 }}
                    label={`${t(`pipeline.portDirection.${port.direction}` as MessageKey)} · ${port.label}${
                      boundLabel !== null ? ` ⇒ ${boundLabel}` : ''
                    }`}
                  />
                </Tooltip>
                <Tooltip title={t('pipeline.deletePort')}>
                  <IconButton
                    size="small"
                    aria-label={t('pipeline.deletePort')}
                    onClick={() =>
                      updateNodeCustomPorts(node.id, custom.filter((p) => p.id !== port.id))
                    }
                  >
                    <DeleteOutlineOutlined fontSize="small" />
                  </IconButton>
                </Tooltip>
              </Stack>
              {/* 输入引脚 + 可绑定类型：追加「绑定参数」下拉（v1.4.1） */}
              {port.direction === 'in' && candidates.length > 0 && (
                <TextField
                  size="small"
                  select
                  fullWidth
                  value={port.bindsParam ?? BIND_NONE_VALUE}
                  inputProps={{ 'aria-label': bindAria(t), 'data-testid': `bind-select-${port.id}` }}
                  onChange={(event) => handleBindChange(port.id, event.target.value)}
                >
                  <MenuItem value={BIND_NONE_VALUE}>{t('pipeline.bindParamNone')}</MenuItem>
                  {candidates.map((field) => (
                    <MenuItem key={field.key} value={field.key}>
                      {`${field.label} (${field.key})`}
                    </MenuItem>
                  ))}
                </TextField>
              )}
            </Stack>
          );
        })}
      </Stack>

      <Stack spacing={0.75} sx={{ mt: 1 }}>
        <TextField
          size="small"
          fullWidth
          value={name}
          placeholder={t('pipeline.portNameAria')}
          inputProps={{ 'aria-label': t('pipeline.portNameAria'), maxLength: PORT_LABEL_MAX }}
          onChange={(event) => setName(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter') {
              handleAdd();
            }
          }}
        />
        <Stack direction="row" spacing={0.5}>
          <TextField
            size="small"
            select
            value={direction}
            sx={{ width: 90 }}
            inputProps={{ 'aria-label': t('pipeline.portDirectionAria') }}
            onChange={(event) => setDirection(event.target.value as CustomPort['direction'])}
          >
            <MenuItem value="out">{t('pipeline.portDirection.out')}</MenuItem>
            <MenuItem value="in">{t('pipeline.portDirection.in')}</MenuItem>
          </TextField>
          <TextField
            size="small"
            select
            value={dataType}
            sx={{ flex: 1, minWidth: 0 }}
            inputProps={{ 'aria-label': t('pipeline.portTypeAria') }}
            onChange={(event) => setDataType(event.target.value as PortDataType)}
          >
            {PORT_DATA_TYPES.map((type) => (
              <MenuItem key={type} value={type}>
                {t(`pipeline.portType.${type}` as MessageKey)}
              </MenuItem>
            ))}
          </TextField>
        </Stack>
        <Button
          size="small"
          variant="outlined"
          startIcon={<AddOutlined />}
          onClick={handleAdd}
        >
          {t('pipeline.addPort')}
        </Button>
      </Stack>
    </Box>
  );
}
