import { useRef, useState } from 'react';

interface LiquidButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'primary' | 'ghost' | 'secondary';
  size?: 'sm' | 'md' | 'lg';
  fullWidth?: boolean;
  loading?: boolean;
  children: React.ReactNode;
  onClickHandler?: (e: React.MouseEvent<HTMLButtonElement>) => void;
  className?: string;
  disabled?: boolean;
}

export function LiquidButton({
  variant = 'primary',
  size = 'md',
  fullWidth = false,
  loading = false,
  children,
  onClickHandler,
  className = '',
  disabled = false,
}: LiquidButtonProps) {
  const [pressed, setPressed] = useState(false);
  const [morph, setMorph] = useState({ x: 0, y: 0, strength: 0 });
  const containerRef = useRef<HTMLDivElement>(null);

  const handleMouseDown = (e: React.MouseEvent) => {
    setPressed(true);
    const rect = containerRef.current?.getBoundingClientRect();
    if (rect) {
      setMorph({
        x: e.clientX - rect.left,
        y: e.clientY - rect.top,
        strength: 1,
      });
    }
    if (onClickHandler && e.currentTarget instanceof HTMLButtonElement) {
      onClickHandler(e as React.MouseEvent<HTMLButtonElement>);
    }
  };

  const handleMouseUp = () => {
    setPressed(false);
    setMorph((p) => ({ ...p, strength: 0 }));
  };

  const handleMouseLeave = () => {
    setPressed(false);
    setMorph((p) => ({ ...p, strength: 0 }));
  };

  const sizeStyles = {
    sm: 'px-3 py-1.5 text-xs',
    md: 'px-4 py-2 text-sm',
    lg: 'px-6 py-3 text-base',
  }[size];

  const variantStyles = {
    primary: {
      base: 'relative overflow-hidden rounded-full border border-red-500/30 text-white shadow-lg shadow-red-900/30',
      bg: 'bg-gradient-to-br from-red-500 to-red-900',
      hover: 'hover:bg-gradient-to-br hover:from-red-400 hover:to-red-800 hover:transform hover:-translate-y-1 hover:shadow-[0_0_40px_rgba(239,68,68,0.4)] hover:border-red-400/50',
    },
    ghost: {
      base: 'rounded-full border border-slate-600/50 text-slate-300',
      bg: 'bg-slate-800/40',
      hover: 'hover:bg-slate-700/80 hover:border-slate-400/50 hover:text-white hover:transform hover:-translate-y-1',
    },
    secondary: {
      base: 'rounded-full border border-slate-600/40 text-slate-300',
      bg: 'bg-slate-800/30',
      hover: 'hover:bg-slate-700 hover:border-slate-500 hover:text-white hover:transform hover:-translate-y-1',
    },
  }[variant];

  return (
    <div
      ref={containerRef}
      className={`relative inline-block ${fullWidth ? 'w-full' : ''}`}
      onMouseDown={handleMouseDown}
      onMouseUp={handleMouseUp}
      onMouseLeave={handleMouseLeave}
    >
      <button
        disabled={disabled || loading}
        onMouseDown={handleMouseDown}
        onMouseUp={handleMouseUp}
        onMouseLeave={handleMouseLeave}
        className={`relative inline-flex items-center justify-center gap-0.5 px-6 py-3 text-sm font-semibold transition-all duration-300 ${
          variantStyles.base
        } ${variantStyles.bg} ${pressed ? variantStyles.hover : ''} ${sizeStyles} ${className} ${
          disabled ? 'opacity-50 cursor-not-allowed' : ''
        }`}
        aria-busy={loading}
      >
        {loading && (
          <span className="flex items-center gap-2 animate-pulse">
            <svg className="w-4 h-4 animate-spin" fill="none" viewBox="0 0 24 24">
              <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
              <path
                className="opacity-75"
                fill="currentColor"
                d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"
              />
            </svg>
            {typeof children === 'string' ? children : 'Loading...'}
          </span>
        )}
        {!loading && children}
      </button>
      {/* Morph liquid effect on press */}
      {morph.strength > 0 && (
        <div
          className="absolute rounded-full bg-white/20 blur-lg pointer-events-none"
          style={{
            left: morph.x,
            top: morph.y,
            width: 0,
            height: 0,
            opacity: morph.strength * 0.4,
            transform: `translate(-50%, -50%) scale(${morph.strength * 2})`,
            transition: 'all 0.4s cubic-bezier(0.34, 1.56, 0.64, 1) out',
          }}
        />
      )}
    </div>
  );
}
