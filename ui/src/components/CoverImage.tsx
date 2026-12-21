import React, { useEffect, useState } from 'react';
import { DEFAULT_COVER_SVG } from '../api';

interface CoverImageProps {
  candidates: Array<string | null | undefined>;
  alt?: string;
  className?: string;
}

export const CoverImage: React.FC<CoverImageProps> = ({
  candidates,
  alt = '',
  className = '',
}) => {
  const validList = candidates.filter(
    (u): u is string => Boolean(u && u.trim().length > 0)
  );
  const keySignature = validList.join('|');
  const [idx, setIdx] = useState(0);

  useEffect(() => {
    setIdx(0);
  }, [keySignature]);

  const currentSrc = validList[idx] ?? DEFAULT_COVER_SVG;

  return (
    <img
      src={currentSrc}
      alt={alt}
      className={className}
      onError={() => {
        if (idx + 1 < validList.length) {
          setIdx((prev) => prev + 1);
        } else if (currentSrc !== DEFAULT_COVER_SVG) {
          setIdx(validList.length);
        }
      }}
    />
  );
};
