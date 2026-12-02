/**
 * AnnotationList —— 当前图像标注列表（T11）。
 * 与画布双向联动：点击条目选中并高亮；hover 条目 hover 高亮；
 * 条目内删除按钮删除单条。类型徽标（矩形/多边形）+ 类别名 + 几何摘要。
 */
import { Box, IconButton, List, ListItem, ListItemText, Tooltip, Typography } from '@mui/material';
import DeleteOutlineOutlined from '@mui/icons-material/DeleteOutlineOutlined';
import CropSquareOutlined from '@mui/icons-material/CropSquareOutlined';
import PolylineOutlined from '@mui/icons-material/PolylineOutlined';
import { useShallow } from 'zustand/react/shallow';
import { MESSAGES } from '@shared/constants/messages';
import { useAnnotateStore } from './useAnnotateStore';
import { labelColor } from './AnnotateCanvas';
import type { Annotation } from '@shared/types';

/** 几何摘要文案：矩形「x,y 128×64」；多边形「5 个顶点」。 */
function shapeSummary(annotation: Annotation): string {
  const shape = annotation.shape;
  if (shape.type === 'rect') {
    return `${Math.round(shape.x)},${Math.round(shape.y)} · ${Math.round(shape.w)}×${Math.round(shape.h)}`;
  }
  return `${shape.points.length} 个顶点`;
}

export default function AnnotationList(): JSX.Element {
  const { annotations, selectedId } = useAnnotateStore(
    useShallow((s) => ({
      annotations: s.annotations,
      selectedId: s.selectedId,
    })),
  );
  const select = useAnnotateStore((s) => s.select);
  const deleteAnnotation = useAnnotateStore((s) => s.deleteAnnotation);
  const setHovered = useAnnotateStore((s) => s.setHoveredId);

  if (annotations.length === 0) {
    return (
      <Box sx={{ p: 2, textAlign: 'center' }}>
        <Typography variant="body2" color="text.secondary">
          暂无标注，请选择左侧工具开始绘制
        </Typography>
      </Box>
    );
  }

  return (
    <List dense disablePadding sx={{ overflowY: 'auto', flex: 1 }}>
      {annotations.map((a) => {
        const color = labelColor(a.label);
        const selected = selectedId === a.id;
        return (
          <ListItem
            key={a.id}
            button
            data-testid={`annotation-item-${a.id}`}
            onClick={() => select(selected ? null : a.id)}
            onMouseEnter={() => setHovered(a.id)}
            onMouseLeave={() => setHovered(null)}
            sx={{
              py: 0.5,
              borderLeft: 3,
              borderColor: selected ? color : 'transparent',
              bgcolor: selected ? 'action.selected' : 'transparent',
            }}
          >
            {a.shape.type === 'rect' ? (
              <CropSquareOutlined sx={{ fontSize: 18, color, mr: 1 }} />
            ) : (
              <PolylineOutlined sx={{ fontSize: 18, color, mr: 1 }} />
            )}
            <ListItemText
              primary={a.label}
              secondary={shapeSummary(a)}
              primaryTypographyProps={{ variant: 'body2', fontWeight: selected ? 600 : 400 }}
              secondaryTypographyProps={{ variant: 'caption' }}
            />
            <Tooltip title="删除">
              <IconButton
                size="small"
                aria-label={`删除标注 ${a.label}`}
                onClick={(e) => {
                  e.stopPropagation();
                  void deleteAnnotation(a.id);
                }}
              >
                <DeleteOutlineOutlined sx={{ fontSize: 16 }} />
              </IconButton>
            </Tooltip>
          </ListItem>
        );
      })}
      {annotations.length > 0 && (
        <Typography variant="caption" color="text.disabled" sx={{ px: 2, py: 1, display: 'block' }}>
          {MESSAGES.ANNOTATION_SAVED}
        </Typography>
      )}
    </List>
  );
}
