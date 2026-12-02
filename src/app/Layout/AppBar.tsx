/**
 * AppBar —— 顶部栏（T02 骨架，T12 接入 ProjectPicker）。
 * 左侧应用名 + OpenCV/推理后端状态徽标；右侧 ProjectPicker（项目切换联动）。
 * 高度冻结 56px（与 Sidebar 常量一致）。
 */
import { Chip, Stack, Toolbar, Typography } from '@mui/material';
import MemoryOutlined from '@mui/icons-material/MemoryOutlined';
import { useUiStore } from '@shared/stores/uiStore';
import { MESSAGES } from '@shared/constants/messages';
import ProjectPicker from '../../features/projects/ProjectPicker';

/** 顶栏高度（px）。 */
export const APP_BAR_HEIGHT = 56;

/** cvStatus → 徽标文案/颜色映射。 */
function cvChipProps(status: 'idle' | 'loading' | 'ready' | 'error'): {
  label: string;
  color: 'default' | 'info' | 'success' | 'error';
} {
  switch (status) {
    case 'loading':
      return { label: '视觉库加载中', color: 'info' };
    case 'ready':
      return { label: '视觉库就绪', color: 'success' };
    case 'error':
      return { label: '视觉库加载失败', color: 'error' };
    case 'idle':
      return { label: '视觉库未加载', color: 'default' };
  }
}

/** ortBackend → 徽标文案/颜色映射（无状态不渲染）。 */
function ortChipProps(backend: 'webgpu' | 'wasm' | 'uninitialized'): {
  label: string;
  color: 'success' | 'default' | 'warning';
} | null {
  switch (backend) {
    case 'webgpu':
      return { label: '推理：WebGPU', color: 'success' };
    case 'wasm':
      return { label: '推理：WASM', color: 'warning' };
    case 'uninitialized':
      return null;
  }
}

export default function AppBar(): JSX.Element {
  const cvStatus = useUiStore((s) => s.cvStatus);
  const ortBackend = useUiStore((s) => s.ortBackend);
  const cv = cvChipProps(cvStatus);
  const ort = ortChipProps(ortBackend);

  return (
    <Toolbar
      sx={{
        minHeight: { xs: APP_BAR_HEIGHT, md: APP_BAR_HEIGHT },
        height: APP_BAR_HEIGHT,
        bgcolor: 'background.paper',
        borderBottom: 1,
        borderColor: 'divider',
        gap: 2,
      }}
    >
      <MemoryOutlined color="primary" />
      <Typography variant="h4" noWrap component="div">
        {MESSAGES.APP_NAME}
      </Typography>
      <Stack direction="row" spacing={1} sx={{ ml: 'auto', alignItems: 'center' }}>
        <Chip size="small" {...cv} />
        {ort !== null && <Chip size="small" {...ort} />}
        {/* 项目选择器（T12 接线：切换即三 store 联动） */}
        <ProjectPicker />
      </Stack>
    </Toolbar>
  );
}
