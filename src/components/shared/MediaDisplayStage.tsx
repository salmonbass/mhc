import type { ReactNode } from 'react';
import { useAppearanceSettings } from '../../lib/appearance';

interface MediaDisplayStageProps {
  children: ReactNode;
  className?: string;
  framedWhenActive?: boolean;
}

export function MediaDisplayStage({
  children,
  className = '',
}: MediaDisplayStageProps) {
  const { settings } = useAppearanceSettings();
  const isCustomBg = settings.bgThemePreset !== 'default';

  return (
    <div className={`mhc-media-stage ${isCustomBg ? 'mhc-media-stage-active' : ''} ${className}`}>
      {children}
    </div>
  );
}
