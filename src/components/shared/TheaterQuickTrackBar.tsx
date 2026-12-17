import { useEffect, useState } from 'react';
import { Check, Pencil, Plus, Star, Tag } from 'lucide-react';
import { BTN_GOLD, BTN_SILVER, INPUT_CLS, TAP_BTN, TAP_ICON_BTN } from '../../lib/ui';

export interface QuickTrackStatusOption {
  value: string;
  label: string;
}

export interface QuickTrackAction {
  label: string;
  status: string;
  progress: number;
  primary?: boolean;
}

interface TheaterQuickTrackBarProps {
  tracked: boolean;
  unitLabel: 'Ep' | 'Ch';
  progressLabel: 'Watched' | 'Read';
  activeNumber: number;
  status: string;
  statusOptions: QuickTrackStatusOption[];
  onStatusChange: (nextStatus: string) => void | Promise<unknown>;
  progressValue: number;
  totalUnits: number;
  allowDecimalProgress?: boolean;
  onCommitProgress: (nextProgress: number) => void | Promise<unknown>;
  rating: number;
  onRatingChange: (nextRating: number) => void | Promise<unknown>;
  collections?: string[];
  hasNotes?: boolean;
  onEditDetails?: () => void;
  quickTrackActions?: QuickTrackAction[];
  onQuickTrack?: (status: string, initialProgress: number) => void | Promise<unknown>;
  quickTrackDisabled?: boolean;
}

export function TheaterQuickTrackBar({
  tracked,
  unitLabel,
  progressLabel,
  activeNumber,
  status,
  statusOptions,
  onStatusChange,
  progressValue,
  totalUnits,
  allowDecimalProgress = false,
  onCommitProgress,
  rating,
  onRatingChange,
  collections,
  hasNotes,
  onEditDetails,
  quickTrackActions,
  onQuickTrack,
  quickTrackDisabled = false,
}: TheaterQuickTrackBarProps) {
  const [draft, setDraft] = useState(String(progressValue));
  const [savingFlash, setSavingFlash] = useState(false);

  useEffect(() => {
    setDraft(String(progressValue));
  }, [progressValue]);

  const flashSaved = () => {
    setSavingFlash(true);
    window.setTimeout(() => setSavingFlash(false), 1200);
  };

  const clampValue = (raw: number) => {
    if (!Number.isFinite(raw) || raw < 0) return 0;
    const rounded = allowDecimalProgress ? Math.round(raw * 100) / 100 : Math.floor(raw);
    return totalUnits > 0 ? Math.min(totalUnits, rounded) : Math.min(10000, rounded);
  };

  const commitDraft = async (nextVal: number) => {
    const clean = clampValue(nextVal);
    setDraft(String(clean));
    if (clean === progressValue) return;
    await onCommitProgress(clean);
    flashSaved();
  };

  if (!tracked) {
    return (
      <div className="bg-[#F7FAFD] dark:bg-[#0F1722] border-t border-[#C5D5E5] dark:border-[#2A425C] px-3 sm:px-4 py-2.5 flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex items-center gap-2 text-xs text-[#355A82] dark:text-[#93ADC7]">
          <Plus className="w-3.5 h-3.5 text-[#1E4770] dark:text-[#7CC4FA] shrink-0" />
          <span className="font-bold">Not in your library yet — quick add while watching:</span>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          {(quickTrackActions || []).map((action) => (
            <button
              key={action.status}
              type="button"
              disabled={quickTrackDisabled}
              onClick={() => void onQuickTrack?.(action.status, action.progress)}
              className={`inline-flex items-center gap-1 px-3 sm:px-2.5 py-1.5 sm:py-1 ${TAP_BTN} text-xs font-bold whitespace-nowrap shrink-0 disabled:opacity-40 ${
                action.primary ? BTN_GOLD : BTN_SILVER
              }`}
            >
              <Plus className="w-3 h-3" />
              {action.label}
            </button>
          ))}
        </div>
      </div>
    );
  }

  const stepAmount = 1;
  const maxAttr = totalUnits > 0 ? totalUnits : 10000;
  const showSyncActive =
    activeNumber > 0 && Math.abs(activeNumber - progressValue) > 0.001 && (totalUnits === 0 || activeNumber <= totalUnits);

  return (
    <div className="bg-[#F7FAFD] dark:bg-[#0F1722] border-t border-[#C5D5E5] dark:border-[#2A425C] px-3 sm:px-4 py-2.5 flex flex-wrap items-center justify-between gap-2.5">
      <div className="flex flex-wrap items-center gap-2 sm:gap-2.5">
        <div className="flex items-center gap-1.5">
          <span className="text-[11px] font-bold text-[#355A82] dark:text-[#93ADC7] whitespace-nowrap">Status:</span>
          <select
            value={status}
            onChange={(e) => {
              void Promise.resolve(onStatusChange(e.target.value)).then(flashSaved);
            }}
            aria-label="Library status"
            className={`px-2 py-1 ${TAP_BTN} text-xs font-bold ${INPUT_CLS}`}
          >
            {statusOptions.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            void commitDraft(Number(draft));
          }}
          className="flex items-center gap-1"
        >
          <span className="text-[11px] font-bold text-[#355A82] dark:text-[#93ADC7] mr-0.5 whitespace-nowrap">
            {progressLabel}:
          </span>
          <button
            type="button"
            disabled={progressValue <= 0}
            onClick={() => void commitDraft(Math.max(0, progressValue - stepAmount))}
            aria-label={`Decrease ${progressLabel.toLowerCase()} count`}
            className={`${TAP_ICON_BTN} px-2.5 sm:px-2 py-1 text-xs font-bold disabled:opacity-35 ${BTN_SILVER}`}
          >
            -
          </button>
          <input
            type="number"
            min={0}
            max={maxAttr}
            step={allowDecimalProgress ? '0.5' : 1}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onBlur={() => {
              if (draft.trim() === '') {
                setDraft(String(progressValue));
                return;
              }
              void commitDraft(Number(draft));
            }}
            aria-label={`${progressLabel} ${unitLabel.toLowerCase()} count`}
            className={`w-16 px-1.5 py-1 ${TAP_BTN} text-xs font-bold tabular-nums text-center ${INPUT_CLS}`}
          />
          <button
            type="button"
            disabled={totalUnits > 0 && progressValue >= totalUnits}
            onClick={() => void commitDraft(progressValue + stepAmount)}
            aria-label={`Increase ${progressLabel.toLowerCase()} count`}
            className={`${TAP_ICON_BTN} px-2.5 sm:px-2 py-1 text-xs font-bold text-[#004C99] dark:text-[#7CC4FA] disabled:opacity-35 ${BTN_SILVER}`}
          >
            +
          </button>
          {totalUnits > 0 && (
            <span className="text-xs font-bold tabular-nums text-[#4C5F73] dark:text-[#93ADC7] ml-0.5 whitespace-nowrap">
              / {totalUnits}
            </span>
          )}
        </form>

        {showSyncActive && (
          <button
            type="button"
            onClick={() => void commitDraft(activeNumber)}
            title={`Set ${progressLabel.toLowerCase()} count to ${unitLabel} ${activeNumber}`}
            className={`px-2.5 sm:px-2 py-1 ${TAP_BTN} text-[11px] font-bold whitespace-nowrap shrink-0 ${BTN_SILVER}`}
          >
            Set {unitLabel} {activeNumber}
          </button>
        )}

        <div className="flex items-center gap-1.5">
          <Star className="w-3.5 h-3.5 text-[#B45309] dark:text-amber-400 shrink-0" />
          <select
            value={rating}
            onChange={(e) => {
              void Promise.resolve(onRatingChange(Number(e.target.value))).then(flashSaved);
            }}
            aria-label="Personal score"
            className={`px-2 py-1 ${TAP_BTN} text-xs font-bold tabular-nums text-[#B45309] dark:text-amber-400 ${INPUT_CLS}`}
          >
            <option value={0}>Unrated</option>
            {[10, 9, 8, 7, 6, 5, 4, 3, 2, 1].map((n) => (
              <option key={n} value={n}>
                {n} / 10
              </option>
            ))}
          </select>
        </div>

        {savingFlash && (
          <span className="inline-flex items-center gap-1 text-[11px] font-bold text-[#1F6B2E] dark:text-emerald-400 whitespace-nowrap">
            <Check className="w-3 h-3" />
            Saved
          </span>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        {collections && collections.length > 0 && (
          <div className="hidden md:flex items-center gap-1 text-[11px]">
            <Tag className="w-3 h-3 text-[#4C5F73] dark:text-[#93ADC7]" />
            {collections.slice(0, 2).map((tag) => (
              <span
                key={tag}
                className="px-1.5 py-0.5 bg-[#E8F3D4] dark:bg-[#1E2E14] text-[#1D3B06] dark:text-[#D9F99D] border border-[#79AC30] dark:border-[#5D8C22] font-bold rounded-xs"
              >
                {tag}
              </span>
            ))}
            {collections.length > 2 && (
              <span className="text-[#4C5F73] dark:text-[#93ADC7] font-bold">+{collections.length - 2}</span>
            )}
          </div>
        )}

        {onEditDetails && (
          <button
            type="button"
            onClick={onEditDetails}
            className={`inline-flex items-center gap-1.5 px-3 sm:px-2.5 py-1.5 sm:py-1 ${TAP_BTN} text-xs font-bold whitespace-nowrap shrink-0 ${BTN_SILVER}`}
          >
            <Pencil className="w-3 h-3 text-[#004C99] dark:text-[#7CC4FA]" />
            {hasNotes || (collections && collections.length > 0) ? 'Edit / Notes & Shelves' : 'Edit Entry'}
          </button>
        )}
      </div>
    </div>
  );
}
