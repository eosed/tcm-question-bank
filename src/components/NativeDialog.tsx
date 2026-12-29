import React, { useEffect, useId, useRef } from 'react';
import { X } from 'lucide-react';

interface NativeDialogProps {
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  maxWidthClass?: string;
  children: React.ReactNode;
  footer?: React.ReactNode;
}

export function NativeDialog({
  open,
  onClose,
  title,
  subtitle,
  maxWidthClass = 'max-w-2xl',
  children,
  footer,
}: NativeDialogProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const titleId = useId();

  useEffect(() => {
    const dlg = dialogRef.current;
    if (!dlg) return;
    if (open && !dlg.open) {
      dlg.showModal();
    } else if (!open && dlg.open) {
      dlg.close();
    }
  }, [open]);

  const handleClose = () => {
    const dlg = dialogRef.current;
    if (dlg) dlg.returnValue = '';
    onClose();
  };

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      onClose={handleClose}
      {...({ closedby: 'any' } as Record<string, string>)}
      className={`apple-dialog ${maxWidthClass}`}
    >
      <div className="flex items-start justify-between gap-4 px-6 py-4 border-b border-black/[0.07]">
        <div>
          <h1 id={titleId} className="text-[17px] font-semibold text-[#1d1d1f] m-0">
            {title}
          </h1>
          {subtitle && <p className="text-[12px] text-[#6e6e73] mt-0.5 mb-0">{subtitle}</p>}
        </div>
        <button
          type="button"
          onClick={handleClose}
          aria-label="关闭弹窗"
          className="w-8 h-8 inline-flex items-center justify-center rounded-lg text-[#6e6e73] hover:bg-black/5 hover:text-[#1d1d1f] cursor-pointer"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <div className="px-6 py-5 scroll-region flex-1">{children}</div>

      {footer && (
        <div className="flex items-center justify-end gap-2.5 px-6 py-3.5 border-t border-black/[0.07] bg-[#fafafa] rounded-b-[14px]">
          {footer}
        </div>
      )}
    </dialog>
  );
}
