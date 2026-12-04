/**
 * PortsEditor —— 节点引脚编辑器（v1.4；参数面板的局部模块）。
 *
 * 职责：
 * - 只读展示工具自带的全部引脚（图像口 + 常见输出口），让用户看到可用连线端点；
 * - 为当前节点追加/删除自定义引脚（方向 + 数据类型），写回 PipelineNode.customPorts；
 * - 引脚 id 由 newId 生成并作为 React Flow Handle id / 边的端口引用，因此只增不改：
 *   名称是用户可见 label，删除时由 store 连带清理引用该端口的边。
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
import { useTranslation } from '@shared/i18n';
import type { MessageKey } from '@shared/i18n';
import { useUiStore } from '@shared/stores/uiStore';
import { newId } from '@shared/utils/id';
import type { CustomPort, PipelineNode, PortDataType } from '@shared/types';
import { updateNodeCustomPorts } from './usePipelineStore';

/** 引脚名称最大长度（避免卡片标签溢出）。 */
const PORT_LABEL_MAX = 24;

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
        {custom.map((port) => (
          <Stack key={port.id} direction="row" spacing={0.5} alignItems="center">
            <Tooltip title={t(`pipeline.portType.${port.dataType}` as MessageKey)}>
              <Chip
                size="small"
                variant="outlined"
                sx={{ borderColor: PORT_TYPE_COLOR[port.dataType], flex: 1, minWidth: 0 }}
                label={`${t(`pipeline.portDirection.${port.direction}` as MessageKey)} · ${port.label}`}
              />
            </Tooltip>
            <Tooltip title={t('pipeline.deletePort')}>
              <IconButton
                size="small"
                aria-label={t('pipeline.deletePort')}
                onClick={() => updateNodeCustomPorts(node.id, custom.filter((p) => p.id !== port.id))}
              >
                <DeleteOutlineOutlined fontSize="small" />
              </IconButton>
            </Tooltip>
          </Stack>
        ))}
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
