/**
 * ProjectPicker —— 顶栏项目选择器（T12，接入 T02 AppBar 占位；v1.2 i18n）。
 * Select 下拉展示全部项目（updatedAt 降序），切换即 selectProject 联动；
 * 无项目时显示引导文案（projects.pickerEmpty）并禁用下拉。
 * aria-label「项目选择器」为 e2e 冻结可访问名（zh 值不变）。
 */
import { MenuItem, Select, type SelectChangeEvent } from '@mui/material';
import { useShallow } from 'zustand/react/shallow';
import { useTranslation } from '@shared/i18n';
import { useProjectStore } from './useProjectStore';

export default function ProjectPicker(): JSX.Element {
  const { projects, currentId } = useProjectStore(
    useShallow((s) => ({ projects: s.projects, currentId: s.currentId })),
  );
  const selectProject = useProjectStore((s) => s.selectProject);
  const { t } = useTranslation();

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
        aria-label={t('projects.pickerAria')}
      >
        <MenuItem value="">
          <em>{t('projects.pickerEmpty')}</em>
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
      aria-label={t('projects.pickerAria')}
      title={t('projects.switchProject')}
    >
      {projects.map((p) => (
        <MenuItem key={p.id} value={p.id}>
          {p.name}
        </MenuItem>
      ))}
    </Select>
  );
}
