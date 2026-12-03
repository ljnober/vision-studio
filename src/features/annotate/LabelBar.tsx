/**
 * LabelBar —— 标注类别与工具选择侧栏（T11；v1.2 i18n）。
 * 上半：绘制工具（选择/矩形/多边形）；下半：类别标签（P0 渲染 Project.labels，
 * 无项目上下文时回退 ['目标']）；点击类别即切换 activeLabel 并同步 settingsStore.lastLabel。
 * 注意：类别名（目标等）是**用户数据不是界面文案**，不进字典（02 §1.2）。
 */
import { Box, Chip, Divider, Stack, Tooltip, Typography } from '@mui/material';
import CursorNormalOutlined from '@mui/icons-material/MouseOutlined';
import CropSquareOutlined from '@mui/icons-material/CropSquareOutlined';
import PolylineOutlined from '@mui/icons-material/PolylineOutlined';
import { useEffect } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { useSettingsStore } from '@shared/stores/settingsStore';
import { DEFAULT_PROJECT_LABELS } from '@shared/constants';
import { useTranslation } from '@shared/i18n';
import type { MessageKey } from '@shared/i18n';
import type { AnnotateStore } from '@shared/contracts/stores';
import { useAnnotateStore } from './useAnnotateStore';

/** 工具条目定义（图标 + 字典 key + store tool 值）。 */
const TOOLS: readonly { tool: AnnotateStore['tool']; labelKey: MessageKey; icon: typeof CropSquareOutlined }[] = [
  { tool: 'select', labelKey: 'annotate.tool.select', icon: CursorNormalOutlined },
  { tool: 'rect', labelKey: 'annotate.tool.rect', icon: CropSquareOutlined },
  { tool: 'polygon', labelKey: 'annotate.tool.polygon', icon: PolylineOutlined },
];

export default function LabelBar(): JSX.Element {
  const { tool, activeLabel, labels } = useAnnotateStore(
    useShallow((s) => ({
      tool: s.tool,
      activeLabel: s.activeLabel,
      labels: s.labels,
    })),
  );
  const setTool = useAnnotateStore((s) => s.setTool);
  const setActiveLabel = useAnnotateStore((s) => s.setActiveLabel);
  const setLastLabel = useSettingsStore((s) => s.setLastLabel);
  const { t } = useTranslation();

  // 类别持久化：切换时同步 settingsStore.lastLabel（下次进入自动恢复）
  useEffect(() => {
    if (activeLabel !== '') {
      setLastLabel(activeLabel);
    }
  }, [activeLabel, setLastLabel]);

  return (
    <Stack
      sx={{ width: 200, flexShrink: 0, borderRight: 1, borderColor: 'divider', overflowY: 'auto' }}
      divider={<Divider flexItem />}
    >
      {/* 工具区 */}
      <Box sx={{ p: 1.5 }}>
        <Typography variant="caption" color="text.secondary" sx={{ mb: 1, display: 'block' }}>
          {t('annotate.drawTools')}
        </Typography>
        <Stack spacing={0.5}>
          {TOOLS.map(({ tool: tl, labelKey, icon: Icon }) => (
            <Chip
              key={tl}
              label={t(labelKey)}
              icon={<Icon />}
              clickable
              color={tool === tl ? 'primary' : 'default'}
              variant={tool === tl ? 'filled' : 'outlined'}
              onClick={() => setTool(tl)}
              sx={{ justifyContent: 'flex-start' }}
            />
          ))}
        </Stack>
      </Box>

      {/* 类别区（P0 固定「目标」，labels 契约已预留多类；类别名是数据不翻译） */}
      <Box sx={{ p: 1.5 }}>
        <Typography variant="caption" color="text.secondary" sx={{ mb: 1, display: 'block' }}>
          {t('annotate.categories')}
        </Typography>
        <Stack direction="row" spacing={0.5} flexWrap="wrap" useFlexGap>
          {(labels.length > 0 ? labels : [...DEFAULT_PROJECT_LABELS]).map((label) => (
            <Tooltip key={label} title={t('annotate.drawWithLabel', { label })}>
              <Chip
                label={label}
                clickable
                size="small"
                color={activeLabel === label ? 'primary' : 'default'}
                variant={activeLabel === label ? 'filled' : 'outlined'}
                onClick={() => setActiveLabel(label)}
              />
            </Tooltip>
          ))}
        </Stack>
        <Typography variant="caption" color="text.disabled" sx={{ mt: 1, display: 'block' }}>
          {t('annotate.polygonHint')}
        </Typography>
      </Box>
    </Stack>
  );
}
