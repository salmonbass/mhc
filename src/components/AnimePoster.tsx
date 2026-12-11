import { memo, useEffect, useState } from 'react';
import { Film } from 'lucide-react';

interface AnimePosterProps {
  src: string;
  alt: string;
  className?: string;
}

export const AnimePoster = memo(function AnimePoster({ src, alt, className = '' }: AnimePosterProps) {
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
  }, [src]);

  if (!src || failed) {
    return (
      <div
        className={`bg-gradient-to-br from-[#181D2A] via-[#121620] to-[#0B0D12] border border-white/[0.08] flex flex-col items-center justify-center p-3 text-center ${className}`}
        aria-label={alt}
      >
        <Film className="w-6 h-6 text-slate-500 mb-2 shrink-0" />
        <span className="text-xs text-slate-400 line-clamp-3 leading-snug">{alt}</span>
      </div>
    );
  }

  return (
    <img
      src={src}
      alt={alt}
      loading="lazy"
      decoding="async"
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
      className={`object-cover bg-[#121620] ${className}`}
    />
  );
});
