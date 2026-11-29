import { type ReactNode } from 'react';

interface PremiumButtonProps {
  children: ReactNode;
  onClick?: () => void;
  onMouseEnter?: () => void;
  onMouseLeave?: () => void;
  onClickHandler?: (e: React.MouseEvent) => void;
  href?: string;
  disabled?: boolean;
  variant?: 'primary' | 'secondary' | 'ghost' | 'danger';
  size?: 'sm' | 'md' | 'lg';
  fullWidth?: boolean;
  loading?: boolean;
  className?: string;
}

const VARIANT_STYLES = {
  primary: 'bg-gradient-to-br from-red-500 to-red-900 text-white shadow-lg shadow-red-900/40 hover:shadow-red-500/30 hover:scale-[1.02] active:scale-95',
  secondary: 'bg-slate-800/50 border border-slate-600/50 text-slate-300 hover:bg-slate-700/50 hover:scale-[1.02] active:scale-95',
  ghost: 'text-slate-400 hover:text-slate-200 hover:bg-slate-800/30 active:scale-95',
  danger: 'bg-rose-500/20 border border-rose-500/30 text-rose-300 hover:bg-rose-500/30 hover:scale-[1.02] active:scale-95',
};

const SIZE_STYLES = {
  sm: 'px-3 py-1.5 text-xs',
  md: 'px-4 py-2 text-sm',
  lg: 'px-6 py-3 text-sm font-semibold',
};

export function PremiumButton({
  children,
  onClick,
  onMouseEnter,
  onMouseLeave,
  onClickHandler,
  href,
  disabled = false,
  variant = 'primary',
  size = 'md',
  fullWidth = false,
  loading = false,
  className,
}: PremiumButtonProps) {
  const handleClick = () => {
    if (href) {
      window.location.href = href;
      return;
    }
    onClick?.();
  };

  const Tag = href ? 'a' : 'button';

  return (
    <Tag
      onClick={(e: React.MouseEvent) => {
        onClickHandler?.(e);
        if (!disabled && !loading) handleClick();
      }}
      onMouseEnter={onMouseEnter}
      onMouseLeave={onMouseLeave}
      disabled={disabled || loading && Tag === 'button' ? true : undefined}
      href={href || undefined}
      className={`rounded-xl ${VARIANT_STYLES[variant]} ${SIZE_STYLES[size]} ${fullWidth ? 'w-full' : ''} transition-all duration-300 ease-out disabled:opacity-40 disabled:pointer-events-none flex items-center justify-center gap-2 ${href ? 'text-center' : ''} ${className ?? ''}`}
    >
      {loading && (
        <svg className="animate-spin h-4 w-4 text-white" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24">
          <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
          <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z" />
        </svg>
      )}
      {children}
    </Tag>
  );
}

interface PremiumCardProps {
  children: ReactNode;
  padding?: 'sm' | 'md' | 'lg';
}

export function PremiumCard({ children, padding = 'md' }: PremiumCardProps) {
  const PADDING = { sm: 'p-4', md: 'p-6', lg: 'p-8' };
  return (
    <div className={`pop rahu-glass-panel rounded-2xl ${PADDING[padding]} shadow-2xl shadow-slate-900/80 border border-slate-700/30`}>
      {children}
    </div>
  );
}

interface StepperProps {
  currentStep: number;
  totalSteps: number;
  stepLabels: string[];
}

export function Stepper({ currentStep, totalSteps, stepLabels }: StepperProps) {
  return (
    <div className="w-full max-w-md">
      <div className="flex justify-between text-[10px] text-slate-500 mb-2 uppercase tracking-wider font-medium">
        {stepLabels.map((label, i) => (
          <span key={i} className={`text-center ${i < currentStep ? 'text-cyan-400' : i === currentStep ? 'text-red-400 font-bold' : 'text-slate-600'}`}>
            {label}
          </span>
        ))}
      </div>
      <div className="h-1.5 overflow-hidden rounded-full bg-slate-800/50">
        <div className="h-full rounded-full bg-gradient-to-r from-red-500 to-cyan-400 transition-all duration-700 ease-out" style={{ width: `${((currentStep) / Math.max(totalSteps - 1, 1)) * 100}%` } } />
      </div>
    </div>
  );
}

interface RelaxingToastProps {
  message: string;
  type?: 'success' | 'info' | 'warning' | 'error';
  visible: boolean;
  onClose: () => void;
}

export function RelaxingToast({ message, type = 'info', visible, onClose }: RelaxingToastProps) {
  if (!visible) return null;

  const STYLE = {
    success: 'border-emerald-400/30 bg-emerald-400/10 text-emerald-300',
    info: 'border-cyan-400/30 bg-cyan-400/10 text-cyan-300',
    warning: 'border-amber-400/30 bg-amber-400/10 text-amber-300',
    error: 'border-rose-400/30 bg-rose-400/10 text-rose-300',
  };

  return (
    <div className={`fixed bottom-6 left-1/2 z-50 w-[calc(100vw-2rem)] max-w-md -translate-x-1/2 ${STYLE[type]} rounded-xl border px-4 py-3 text-sm shadow-2xl shadow-black/50 animate-in slide-in-from-bottom fade-in duration-300`}>
      <div className="flex items-center gap-2">
        {type === 'success' && '✓'}
        {type === 'info' && 'ℹ️'}
        {type === 'warning' && '⚠️'}
        {type === 'error' && '⚠️'}
        <span className="flex-1">{message}</span>
        <button onClick={onClose} className="text-slate-400 hover:text-white">✕</button>
      </div>
    </div>
  );
}
