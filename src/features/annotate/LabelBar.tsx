/**
 * LabelBar —— 标注类别与工具选择侧栏（T11）。
 * 上半：绘制工具（选择/矩形/多边形）；下半：类别标签（P0 渲染 Project.labels，
 * 无项目上下文时回退 ['目标']）；点击类别即切换 activeLabel 并同步 settingsStore.lastLabel。
 */
import { Box, Chip, Divider, Stack, Tooltip, Typography } from '@mui/material';
import CursorNormalOutlined from '@mui/icons-material/MouseOutlined';
import CropSquareOutlined from '@mui/icons-material/CropSquareOutlined';
import PolylineOutlined from '@mui/icons-material/PolylineOutlined';
import { useEffect } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { useSettingsStore } from '@shared/stores/settingsStore';
import { DEFAULT_PROJECT_LABELS } from '@shared/constants';
import type { AnnotateStore } from '@shared/contracts/stores';
import { useAnnotateStore } from './useAnnotateStore';

/** 工具条目定义（图标 + 中文标签 + store tool 值）。 */
const TOOLS: readonly { tool: AnnotateStore['tool']; label: string; icon: typeof CropSquareOutlined }[] = [
  { tool: 'select', label: '选择 / 移动', icon: CursorNormalOutlined },
  { tool: 'rect', label: '矩形标注', icon: CropSquareOutlined },
  { tool: 'polygon', label: '多边形标注', icon: PolylineOutlined },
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
          绘制工具
        </Typography>
        <Stack spacing={0.5}>
          {TOOLS.map(({ tool: t, label, icon: Icon }) => (
            <Chip
              key={t}
              label={label}
              icon={<Icon />}
              clickable
              color={tool === t ? 'primary' : 'default'}
              variant={tool === t ? 'filled' : 'outlined'}
              onClick={() => setTool(t)}
              sx={{ justifyContent: 'flex-start' }}
            />
          ))}
        </Stack>
      </Box>

      {/* 类别区（P0 固定「目标」，labels 契约已预留多类） */}
      <Box sx={{ p: 1.5 }}>
        <Typography variant="caption" color="text.secondary" sx={{ mb: 1, display: 'block' }}>
          标注类别
        </Typography>
        <Stack direction="row" spacing={0.5} flexWrap="wrap" useFlexGap>
          {(labels.length > 0 ? labels : [...DEFAULT_PROJECT_LABELS]).map((label) => (
            <Tooltip key={label} title={`以「${label}」绘制`}>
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
          多边形：单击落点，双击结束
        </Typography>
      </Box>
    </Stack>
  );
}
