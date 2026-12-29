import React, { useId } from 'react';

export interface SegmentedOption<T extends string> {
  value: T;
  label: string;
  badge?: string | number;
}

interface SegmentedControlProps<T extends string> {
  value: T;
  onChange: (value: T) => void;
  options: Array<SegmentedOption<T>>;
  ariaLabel: string;
  fullWidth?: boolean;
}

export function SegmentedControl<T extends string>({
  value,
  onChange,
  options,
  ariaLabel,
  fullWidth = false,
}: SegmentedControlProps<T>) {
  const groupId = useId();

  return (
    <div
      role="radiogroup"
      aria-label={ariaLabel}
      className={`inline-flex flex-wrap items-center gap-0.5 p-1 rounded-[10px] bg-[#ebebef] border border-black/[0.04] ${
        fullWidth ? 'w-full' : ''
      }`}
    >
      {options.map((opt) => {
        const active = opt.value === value;
        const inputId = `${groupId}-${opt.value}`;
        return (
          <label
            key={opt.value}
            htmlFor={inputId}
            className={`relative flex items-center justify-center gap-1.5 px-3.5 min-h-[32px] rounded-[7px] text-[13px] font-medium cursor-pointer select-none transition-all ${
              fullWidth ? 'flex-1' : ''
            } ${
              active
                ? 'bg-white text-[#1d1d1f] shadow-[0_1px_3px_rgba(0,0,0,0.1)]'
                : 'text-[#6e6e73] hover:text-[#1d1d1f]'
            }`}
          >
            <input
              id={inputId}
              type="radio"
              name={groupId}
              value={opt.value}
              checked={active}
              onChange={() => onChange(opt.value)}
              className="visually-hidden"
            />
            <span>{opt.label}</span>
            {opt.badge !== undefined && (
              <span
                className={`text-[11px] px-1.5 py-0.2 rounded-full ${
                  active ? 'bg-[#0071e3]/10 text-[#0071e3]' : 'bg-black/5 text-[#6e6e73]'
                }`}
              >
                {opt.badge}
              </span>
            )}
          </label>
        );
      })}
    </div>
  );
}
