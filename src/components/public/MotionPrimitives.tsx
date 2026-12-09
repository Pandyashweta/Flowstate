import React, { useRef } from 'react';
import {
  motion,
  useScroll,
  useSpring,
  useTransform,
} from 'motion/react';

export const ARIXO_EASE: [number, number, number, number] = [0.22, 1, 0.36, 1];

export const ARIXO_SPRING = {
  type: 'spring' as const,
  stiffness: 260,
  damping: 36,
  mass: 0.9,
};

export const ARIXO_SNAPPY_SPRING = {
  type: 'spring' as const,
  stiffness: 420,
  damping: 32,
  mass: 0.65,
};

interface ScrollRevealProps {
  children: React.ReactNode;
  className?: string;
  delay?: number;
  y?: number;
}

export const ScrollReveal: React.FC<ScrollRevealProps> = ({
  children,
  className,
  delay = 0,
  y = 24,
}) => {
  return (
    <motion.div
      initial={{ opacity: 0, y }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true, amount: 0.16 }}
      transition={{
        duration: 0.65,
        delay,
        ease: ARIXO_EASE,
      }}
      className={className}
    >
      {children}
    </motion.div>
  );
};

interface MaskedHeadlineLineProps {
  children: React.ReactNode;
  delay?: number;
  className?: string;
}

export const MaskedHeadlineLine: React.FC<MaskedHeadlineLineProps> = ({
  children,
  delay = 0,
  className,
}) => {
  return (
    <span className="block overflow-hidden pb-[0.06em] -mb-[0.06em]">
      <motion.span
        initial={{ y: '108%', opacity: 0 }}
        animate={{ y: '0%', opacity: 1 }}
        transition={{
          duration: 0.72,
          delay,
          ease: ARIXO_EASE,
        }}
        className={`block ${className ?? ''}`}
      >
        {children}
      </motion.span>
    </span>
  );
};

interface ScrollTiltFrameProps {
  children: React.ReactNode;
  className?: string;
}

export const ScrollTiltFrame: React.FC<ScrollTiltFrameProps> = ({
  children,
  className,
}) => {
  const ref = useRef<HTMLDivElement>(null);
  const { scrollYProgress } = useScroll({
    target: ref,
    offset: ['start end', 'center center'],
  });

  const smoothProgress = useSpring(scrollYProgress, {
    stiffness: 160,
    damping: 28,
    mass: 0.4,
  });

  const rotateX = useTransform(smoothProgress, [0, 1], [5.5, 0]);
  const scale = useTransform(smoothProgress, [0, 1], [0.972, 1]);
  const y = useTransform(smoothProgress, [0, 1], [22, 0]);

  return (
    <div ref={ref} style={{ perspective: 1400 }} className={className}>
      <motion.div
        initial={{ opacity: 0, y: 36 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.85, delay: 0.3, ease: ARIXO_EASE }}
        style={{
          rotateX,
          scale,
          y,
          transformStyle: 'preserve-3d',
          willChange: 'transform',
        }}
      >
        {children}
      </motion.div>
    </div>
  );
};

interface CompactAudioVisualizerProps {
  bars?: number;
  height?: number;
  active?: boolean;
  tone?: 'dark' | 'light';
  className?: string;
}

const WAVE_WEIGHTS = [
  0.34, 0.58, 0.86, 0.48, 0.96, 0.72, 0.4, 0.9, 0.66, 0.52,
  0.94, 0.62, 0.36, 0.82, 0.54, 0.76, 0.44, 0.88, 0.6, 0.38,
  0.74, 0.5, 0.84, 0.42,
];

export const CompactAudioVisualizer: React.FC<CompactAudioVisualizerProps> = ({
  bars = 20,
  height = 36,
  active = true,
  tone = 'dark',
  className = '',
}) => {
  const barColor = tone === 'dark' ? 'bg-black' : 'bg-white';

  return (
    <div
      aria-hidden="true"
      className={`inline-flex items-center justify-center gap-[3px] ${className}`}
      style={{ height }}
    >
      {Array.from({ length: bars }).map((_, idx) => {
        const weight = WAVE_WEIGHTS[idx % WAVE_WEIGHTS.length];
        const barH = Math.max(8, Math.round(height * weight));
        const duration = 0.72 + ((idx * 17) % 9) * 0.085;
        const delay = ((idx * 11) % 10) * 0.07;

        return (
          <span
            key={idx}
            className={`w-[2.5px] rounded-full ${barColor} ${
              active ? 'animate-voice-bar' : 'opacity-30'
            }`}
            style={{
              height: `${barH}px`,
              opacity: active ? 0.32 + weight * 0.68 : 0.25,
              animationDuration: `${duration}s`,
              animationDelay: `${delay}s`,
            }}
          />
        );
      })}
    </div>
  );
};
