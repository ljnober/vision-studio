/**
 * LoadingOverlay —— 通用加载遮罩（T02）。
 * 覆盖父容器（父需 position:relative/absolute/fixed），展示圆形进度与可选提示文字；
 * progress ∈ [0,100] 时显示线性进度条（如 OpenCV 加载进度），缺省显示环形 spinner。
 */
import type { ReactNode } from 'react';
import { Box, CircularProgress, LinearProgress, Typography } from '@mui/material';

export interface LoadingOverlayProps {
  /** 加载提示文字（如「正在加载 OpenCV 运行时…」） */
  text?: string;
  /** 0~100 确定性进度；缺省渲染环形 spinner */
  progress?: number;
  /** 遮罩下方附加内容（如取消按钮） */
  children?: ReactNode;
}

/** 遮罩层级：盖住父容器内常规内容即可，低于 Dialog/Snackbar。 */
const OVERLAY_Z_INDEX = 1000;
/** 环形 spinner 尺寸（px）。 */
const SPINNER_SIZE = 44;

/** LoadingOverlay：纯展示组件，无内部状态。 */
export default function LoadingOverlay({
  text,
  progress,
  children,
}: LoadingOverlayProps): JSX.Element {
  const determinate = typeof progress === 'number';

  return (
    <Box
      sx={{
        position: 'absolute',
        inset: 0,
        zIndex: OVERLAY_Z_INDEX,
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 1.5,
        bgcolor: 'rgba(255, 255, 255, 0.75)',
        backdropFilter: 'blur(1px)',
      }}
    >
      {determinate ? (
        <Box sx={{ width: '60%', maxWidth: 320 }}>
          <LinearProgress variant="determinate" value={progress} />
          <Typography variant="caption" color="text.secondary" sx={{ mt: 0.5, display: 'block' }}>
            {Math.round(progress)}%
          </Typography>
        </Box>
      ) : (
        <CircularProgress size={SPINNER_SIZE} />
      )}
      {text !== undefined && text.length > 0 && (
        <Typography variant="body2" color="text.secondary">
          {text}
        </Typography>
      )}
      {children}
    </Box>
  );
}
