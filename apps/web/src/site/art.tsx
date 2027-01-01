'use client';

import Image from 'next/image';
import { useRef } from 'react';

/** The opening tooth. It leans a little towards the mouse. */
export function Pearl() {
  const art = useRef<HTMLDivElement>(null);
  const lean = (x: number, y: number) => {
    if (art.current) art.current.style.transform = `translate(${x}px, ${y}px)`;
  };
  return (
    <div
      aria-hidden
      className="pearl"
      onPointerMove={(event) => {
        if (
          event.pointerType !== 'mouse' ||
          window.matchMedia('(prefers-reduced-motion: reduce)').matches
        )
          return;
        const box = event.currentTarget.getBoundingClientRect();
        lean(
          (event.clientX - box.x - box.width / 2) * 0.04,
          (event.clientY - box.y - box.height / 2) * 0.04
        );
      }}
      onPointerLeave={() => lean(0, 0)}
    >
      <div ref={art} style={{ transition: 'transform 0.45s cubic-bezier(0.2, 0.8, 0.3, 1)' }}>
        <Image
          priority
          src="/art/pearl.webp"
          width={1254}
          height={1254}
          sizes="(max-width: 760px) 84vw, 580px"
          alt=""
          draggable={false}
          unoptimized
        />
      </div>
    </div>
  );
}

export function Waves() {
  return (
    <svg
      className="waves"
      viewBox="0 0 1500 460"
      preserveAspectRatio="none"
      aria-hidden="true"
      fill="none"
    >
      {Array.from({ length: 20 }, (_, i) => (
        <path
          key={i}
          d={`M-30 ${42 + i * 13} C310 ${435 + i * 5} 530 ${490 - i * 7} 855 ${360 + i * 5} S1370 ${202 + i * 12} 1550 ${60 + i * 10}`}
        />
      ))}
    </svg>
  );
}
