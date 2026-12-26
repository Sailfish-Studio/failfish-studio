/**
 * 项目管理器对话框：新建项目（模板卡 + 工程名）与重命名。
 */
import { useEffect, useState } from 'react';
import type { ProjectKind } from '@failfish-studio/core';
import { PROJECT_TEMPLATES } from '@failfish-studio/editor';
import { Button, Dialog, TextField } from '@failfish-studio/ui';

export interface NewProjectDialogProps {
  open: boolean;
  onClose(): void;
  onConfirm(kind: ProjectKind, name: string): void;
}

export function NewProjectDialog({ open, onClose, onConfirm }: NewProjectDialogProps) {
  const [kind, setKind] = useState<ProjectKind>('2d');
  const [name, setName] = useState('');

  useEffect(() => {
    if (open) setName('');
  }, [open]);

  const confirm = (): void => {
    const trimmed = name.trim();
    if (trimmed.length === 0) return;
    onConfirm(kind, trimmed);
  };

  return (
    <Dialog open={open} onClose={onClose} title="新建项目" width={640}>
      <div className="ff-newproject">
        <div className="ff-newproject__cards" role="radiogroup" aria-label="项目模板">
          {PROJECT_TEMPLATES.map((template) => (
            <button
              key={template.kind}
              type="button"
              role="radio"
              aria-checked={kind === template.kind}
              className={`ff-newproject__card${kind === template.kind ? ' ff-newproject__card--active' : ''}`}
              onClick={() => setKind(template.kind)}
            >
              <span className={`ff-newproject__kind ff-newproject__kind--${template.kind}`}>
                {template.kind === '3d' ? '3D' : template.kind === '2d' ? '2D' : '空'}
              </span>
              <span className="ff-newproject__card-title">{template.title}</span>
              <span className="ff-newproject__card-desc">{template.description}</span>
            </button>
          ))}
        </div>
        <div className="ff-newproject__form">
          <TextField
            label="工程名"
            value={name}
            placeholder="我的项目"
            onChange={setName}
            onKeyDown={(e) => {
              if (e.key === 'Enter') confirm();
            }}
          />
          <div className="ff-newproject__actions">
            <Button onClick={onClose}>取消</Button>
            <Button variant="primary" disabled={name.trim().length === 0} onClick={confirm}>
              创建并打开
            </Button>
          </div>
        </div>
      </div>
    </Dialog>
  );
}

export interface RenameDialogProps {
  open: boolean;
  initialName: string;
  onClose(): void;
  onConfirm(name: string): void;
}

export function RenameDialog({ open, initialName, onClose, onConfirm }: RenameDialogProps) {
  const [name, setName] = useState(initialName);
  useEffect(() => {
    if (open) setName(initialName);
  }, [open, initialName]);

  const confirm = (): void => {
    const trimmed = name.trim();
    if (trimmed.length === 0) return;
    onConfirm(trimmed);
  };

  return (
    <Dialog open={open} onClose={onClose} title="重命名项目" width={420}>
      <div className="ff-rename">
        <TextField
          label="项目名称"
          value={name}
          autoFocus
          onChange={setName}
          onKeyDown={(e) => {
            if (e.key === 'Enter') confirm();
          }}
        />
        <div className="ff-rename__actions">
          <Button onClick={onClose}>取消</Button>
          <Button variant="primary" disabled={name.trim().length === 0} onClick={confirm}>
            保存
          </Button>
        </div>
      </div>
    </Dialog>
  );
}
