/**
 * AnnotatePage —— 标注工作台页占位（T02，T12 替换为真实实现）。
 */
import { Box, Paper, Typography } from '@mui/material';
import EmptyState from '@shared/components/EmptyState';
import EditOutlined from '@mui/icons-material/EditOutlined';

/** 占位页说明文案。 */
const PLACEHOLDER_HINT = '该页面为占位骨架，人工标注与 AI 辅助标注将在后续任务中上线。';

export default function AnnotatePage(): JSX.Element {
  return (
    <Box sx={{ height: '100%', overflow: 'auto', p: 3, boxSizing: 'border-box' }}>
      <Paper variant="outlined" sx={{ borderRadius: 2 }}>
        <EmptyState
          icon={EditOutlined}
          title="标注工作台"
          description={PLACEHOLDER_HINT}
        />
      </Paper>
      <Typography variant="caption" color="text.disabled" sx={{ mt: 2, display: 'block' }}>
        规划能力：矩形 / 多边形标注，标注结果导出。
      </Typography>
    </Box>
  );
}
