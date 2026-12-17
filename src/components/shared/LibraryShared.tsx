import type { RefObject } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { BTN_SILVER, PANEL_HEADER, TAP_BTN, TAP_ICON_BTN } from '../../lib/ui';

export function LibraryStatsGrid({
  items,
}: {
  items: Array<{ label: string; val: string | number; accent?: boolean }>;
}) {
  return (
    <section className="grid grid-cols-2 sm:grid-cols-4 bg-[#EEF4FA] dark:bg-[#131E2C] border border-[#9EB6CE] dark:border-[#2E4866] divide-y sm:divide-y-0 sm:divide-x divide-[#BBD0E4] dark:divide-[#2A425C]">
      {items.map((s) => (
        <div key={s.label} className="px-3 sm:px-4 py-2.5">
          <p className="text-[11px] font-bold text-[#4D6C8C] dark:text-[#93ADC7]">{s.label}</p>
          <p
            className={`mt-0.5 text-xl sm:text-2xl font-bold tabular-nums ${
              s.accent ? 'text-[#B45309] dark:text-amber-400' : 'text-[#1E4770] dark:text-[#E6EEF6]'
            }`}
          >
            {s.val}
          </p>
        </div>
      ))}
    </section>
  );
}

export function LibraryStatusTabs<T extends string>({
  tabs,
  counts,
  activeTab,
  onSelect,
}: {
  tabs: ReadonlyArray<{ id: T; label: string }>;
  counts: Record<T, number>;
  activeTab: T;
  onSelect: (tab: T) => void;
}) {
  return (
    <div className="flex items-end gap-1 overflow-x-auto no-scrollbar">
      {tabs.map((tab) => (
        <button
          key={tab.id}
          type="button"
          onClick={() => onSelect(tab.id)}
          aria-pressed={activeTab === tab.id}
          className={`px-3 py-1.5 ${TAP_BTN} text-xs font-bold whitespace-nowrap shrink-0 rounded-t-xs border border-b-0 transition-colors ${
            activeTab === tab.id
              ? 'mhc-seg-active'
              : 'bg-[#EEF4FA] dark:bg-[#131E2C] text-[#1E4770] dark:text-[#93ADC7] border-[#9AB0C6] dark:border-[#2E4866] hover:bg-white dark:hover:bg-[#19283B]'
          }`}
        >
          {tab.label} ({counts[tab.id]})
        </button>
      ))}
    </div>
  );
}

export function RecentScrollHeader({
  title,
  count,
  scrollRef,
  leftLabel,
  rightLabel,
}: {
  title: string;
  count: number;
  scrollRef: RefObject<HTMLDivElement | null>;
  leftLabel: string;
  rightLabel: string;
}) {
  return (
    <div className={`${PANEL_HEADER} px-3 sm:px-4 py-2 flex flex-wrap items-center justify-between gap-2`}>
      <div className="flex items-baseline gap-2.5">
        <h1 className="text-sm sm:text-base font-bold">{title}</h1>
        {count > 0 && (
          <span className="text-xs text-[#DCE7F2] dark:text-[#93ADC7] tabular-nums">({count} recent)</span>
        )}
      </div>
      {count > 0 && (
        <div className="flex items-center gap-1.5">
          {[
            { dir: -520, label: leftLabel, Icon: ChevronLeft },
            { dir: 520, label: rightLabel, Icon: ChevronRight },
          ].map(({ dir, label, Icon }) => (
            <button
              key={dir}
              type="button"
              aria-label={label}
              onClick={() => scrollRef.current?.scrollBy({ left: dir, behavior: 'smooth' })}
              className={`p-1.5 sm:p-1 ${TAP_ICON_BTN} ${BTN_SILVER}`}
            >
              <Icon className="w-3.5 h-3.5" />
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
