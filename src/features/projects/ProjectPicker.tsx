/**
 * ProjectPicker —— 顶栏项目选择器（T12，接入 T02 AppBar 占位）。
 * Select 下拉展示全部项目（updatedAt 降序），切换即 selectProject 联动；
 * 无项目时显示引导文案「未选择项目」并禁用下拉。
 */
import { MenuItem, Select, type SelectChangeEvent } from '@mui/material';
import { useShallow } from 'zustand/react/shallow';
import { useProjectStore } from './useProjectStore';

/** 无项目时的占位文案（与 T02 AppBar 占位一致）。 */
const EMPTY_LABEL = '未选择项目';

export default function ProjectPicker(): JSX.Element {
  const { projects, currentId } = useProjectStore(
    useShallow((s) => ({ projects: s.projects, currentId: s.currentId })),
  );
  const selectProject = useProjectStore((s) => s.selectProject);

  const handleChange = (e: SelectChangeEvent): void => {
    const id = e.target.value;
    if (id !== '') {
      void selectProject(id);
    }
  };

  if (projects.length === 0) {
    return (
      <Select
        size="small"
        value=""
        displayEmpty
        disabled
        sx={{ minWidth: 160, maxWidth: 240 }}
        aria-label="项目选择器"
      >
        <MenuItem value="">
          <em>{EMPTY_LABEL}</em>
        </MenuItem>
      </Select>
    );
  }

  return (
    <Select
      size="small"
      value={currentId ?? ''}
      onChange={handleChange}
      sx={{ minWidth: 160, maxWidth: 240 }}
      aria-label="项目选择器"
      title="切换项目"
    >
      {projects.map((p) => (
        <MenuItem key={p.id} value={p.id}>
          {p.name}
        </MenuItem>
      ))}
    </Select>
  );
}
