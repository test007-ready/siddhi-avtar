export type OrbMode = 'rest' | 'listening' | 'thinking' | 'speaking';

interface AIOrbProps {
  mode?: OrbMode;
  size?: number;
  className?: string;
}

/**
 * Rahu Eclipse Orb — premium layered animation in pure CSS:
 * rotating corona, gold hairline glint, orbiting ember, dark asura disc,
 * slitted pupils that blink, and an expanding pulse halo.
 * Zero JS frame loop, GPU-composited, lightweight by design.
 */
export function AIOrb({ mode = 'rest', size = 64, className }: AIOrbProps) {
  const orbClasses = [
    'rahu-orb',
    `rahu-orb--${mode}`,
    className,
  ].filter(Boolean).join(' ');

  return (
    <div
      className={orbClasses}
      style={{ '--size': `${size}px` } as React.CSSProperties}
      role="status"
      aria-label={`Rahu AI agent — ${mode}`}
    >
      <span className="rahu-pulse" />
      <span className="rahu-corona" />
      <span className="rahu-glint" />
      <span className="rahu-horn rahu-horn-l" />
      <span className="rahu-horn rahu-horn-r" />
      <span className="rahu-disc">
        <span className="rahu-eye rahu-eye-l" />
        <span className="rahu-eye rahu-eye-r" />
      </span>
      <span className="rahu-ember" />
    </div>
  );
}
