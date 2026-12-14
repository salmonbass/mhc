export const BTN_GOLD = 'mhc-btn-primary rounded-xs hover:brightness-105';

export const BTN_SILVER = 'mhc-btn-secondary rounded-xs hover:brightness-105';

export const BTN_GREEN = 'mhc-btn-accent rounded-xs hover:brightness-105';

export const BTN_TRACKED =
  'bg-[#EEF7F0] dark:bg-[#11241B] text-[#14532D] dark:text-emerald-300 border border-[#6EB884] dark:border-[#2F754B] rounded-xs';

export const PANEL_HEADER = 'mhc-panel-header';

export const MODAL_HEADER = 'mhc-modal-header';

export const INPUT_CLS =
  'bg-white dark:bg-[#090E14] border border-[#6E8EA8] dark:border-[#3A5778] text-[#111111] dark:text-[#F0F6FC] placeholder:text-[#6E849C] focus:outline-none';

export const TAB_BAR_CLS =
  'border-b border-[#B7C8DA] dark:border-[#2E4866] bg-[#F7FAFD] dark:bg-[#131E2C] px-2 pt-2 flex flex-wrap items-end gap-1';

export const SEG_GROUP =
  'flex items-center p-0.5 bg-[#EEF4FA] dark:bg-[#131E2C] border border-[#9FB4C9] dark:border-[#2E4866]';

export const segBtn = (active: boolean) =>
  `px-2.5 py-1 text-xs font-bold transition-colors whitespace-nowrap shrink-0 ${
    active ? 'mhc-seg-active' : 'text-[#355A82] dark:text-[#93ADC7]'
  }`;

export function folderTabCls(active: boolean): string {
  return `px-3 py-1.5 text-xs font-bold border-t border-x rounded-t-xs transition-colors whitespace-nowrap ${
    active
      ? 'bg-white dark:bg-[#0F1722] border-[#8EA8C3] dark:border-[#3A5A7D] text-[#111111] dark:text-white -mb-[1px] pb-[7px]'
      : 'bg-[linear-gradient(180deg,#FFFFFF_0%,#E6EEF6_100%)] dark:bg-[linear-gradient(180deg,#223247_0%,#182433_100%)] border-[#B8C9DA] dark:border-[#2B435F] text-[#355A82] dark:text-[#93ADC7] hover:text-[#004C99] dark:hover:text-[#7CC4FA]'
  }`;
}
