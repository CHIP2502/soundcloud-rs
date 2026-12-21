import React from 'react';

interface VinylArtworkProps {
  artworkUrl: string;
  isPlaying: boolean;
  size?: 'md' | 'lg';
  onClick?: () => void;
}

export const VinylArtwork: React.FC<VinylArtworkProps> = ({
  artworkUrl,
  isPlaying,
  size = 'md',
  onClick,
}) => {
  const isLarge = size === 'lg';
  const sleeveCls = isLarge ? 'w-56 h-56 rounded-3xl' : 'w-28 h-28 rounded-2xl';
  const discCls = isLarge ? 'w-52 h-52' : 'w-26 h-26';
  const labelCls = isLarge ? 'w-18 h-18' : 'w-9 h-9';
  const slideOffset = isPlaying
    ? isLarge
      ? 'translate-x-20'
      : 'translate-x-9'
    : isLarge
    ? 'translate-x-8'
    : 'translate-x-3.5';

  return (
    <div
      onClick={onClick}
      className={`group relative flex items-center shrink-0 ${
        isLarge ? 'pr-20' : 'pr-9'
      } ${onClick ? 'cursor-pointer' : ''}`}
    >
      {/* Grooved Spinning Vinyl Disc peeking behind the sleeve */}
      <div
        className={`pointer-events-none absolute left-1 rounded-full shadow-[0_12px_34px_rgba(0,0,0,0.85)] border border-white/10 transition-transform duration-700 ease-out ${discCls} ${slideOffset}`}
      >
        <div
          style={{ animationPlayState: isPlaying ? 'running' : 'paused' }}
          className="w-full h-full rounded-full vinyl-disc relative flex items-center justify-center overflow-hidden"
        >
          <div className="absolute inset-0 vinyl-sheen" />
          {/* Center Album Label + Spindle Hole */}
          <div
            className={`relative rounded-full overflow-hidden border-2 border-zinc-900 shadow-inner ${labelCls}`}
          >
            <img
              src={artworkUrl}
              alt=""
              className="w-full h-full object-cover"
            />
            <div className="absolute inset-0 flex items-center justify-center">
              <div className="w-2 h-2 rounded-full bg-[#090a0f] border border-white/30" />
            </div>
          </div>
        </div>
      </div>

      {/* Front High-Res Album Sleeve with Ambient Glow & Specular Glass Rim */}
      <div
        className={`relative z-10 overflow-hidden border border-white/20 shadow-[0_18px_42px_rgba(0,0,0,0.68)] transition-transform duration-500 group-hover:scale-[1.03] ${sleeveCls}`}
      >
        <img
          src={artworkUrl}
          alt=""
          className="w-full h-full object-cover"
        />
        {/* Subtle top-left glass reflection */}
        <div className="pointer-events-none absolute inset-0 bg-gradient-to-br from-white/[0.14] via-transparent to-black/30" />
      </div>
    </div>
  );
};
