import React, { useState } from 'react';
import { FolderLock } from 'lucide-react';
import type { MajorWithChapters } from '@shared/types';
import { SegmentedControl } from '@/components/SegmentedControl';
import { QuestionEditor } from '@/components/QuestionEditor';
import { ExcelImportPanel } from '@/components/ExcelImportPanel';

interface TeacherSubmitPageProps {
  majors: MajorWithChapters[];
  onQuestionCreated: () => void;
}

export function TeacherSubmitPage({ majors, onQuestionCreated }: TeacherSubmitPageProps) {
  const [entryMode, setEntryMode] = useState<'single' | 'excel'>('single');

  const hasAssignedChapters = majors.some((m) =>
    m.chapters.some((c) => c.canSubmit || c.children.some((s) => s.canSubmit))
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-[24px] font-semibold tracking-tight text-[#1d1d1f] m-0">
            录入新题
          </h1>
          <p className="text-[13.5px] text-[#6e6e73] mt-1 mb-0">
            仅展示管理员分配给您的负责章节，支持单题可视化编辑或 Excel 表格批量导入
          </p>
        </div>

        {hasAssignedChapters && (
          <SegmentedControl<'single' | 'excel'>
            ariaLabel="选择录题方式"
            value={entryMode}
            onChange={setEntryMode}
            options={[
              { value: 'single', label: '单题录入' },
              { value: 'excel', label: 'Excel 批量导入' },
            ]}
          />
        )}
      </div>

      {!hasAssignedChapters ? (
        <div className="hig-card p-12 text-center space-y-3">
          <div className="w-12 h-12 mx-auto rounded-full bg-[#f5f5f7] flex items-center justify-center">
            <FolderLock className="w-6 h-6 text-[#86868b]" />
          </div>
          <h2 className="text-[16px] font-semibold text-[#1d1d1f] m-0">暂未分配出题章节</h2>
          <p className="text-[13.5px] text-[#6e6e73] max-w-md mx-auto m-0">
            请联系管理员在「教师权限」中为您勾选分配负责的教材章节，分配完成后刷新即可开始录题。
          </p>
        </div>
      ) : entryMode === 'single' ? (
        <QuestionEditor
          majors={majors}
          showKeepAddingToggle
          onSuccess={() => onQuestionCreated()}
        />
      ) : (
        <ExcelImportPanel onImported={() => onQuestionCreated()} />
      )}
    </div>
  );
}
