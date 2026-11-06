import { useEffect, useRef, type ReactNode } from 'react';
import { ArrowUpRight, Bike, Check, X } from 'lucide-react';
import {
  duration,
  formatMinutes,
  intensityCategory,
  WORKOUT_CATEGORIES,
  type Workout,
} from './domain';

export function Brand() {
  return (
    <div className="brand">
      <span className="brand-mark">
        <i />
        <i />
        <i />
      </span>
      <span>
        dropped<span className="brand-period">.</span>
      </span>
    </div>
  );
}
export function WorkoutChart({
  workout,
  compact = false,
  ftp,
}: {
  workout: Workout;
  compact?: boolean;
  ftp?: number | null;
}) {
  const total = duration(workout);
  const scale =
    140 / Math.max(130, ...workout.blocks.map((block) => block.intensity));
  let offset = 0;
  return (
    <div className={`workout-chart ${compact ? 'compact' : ''}`}>
      <svg
        viewBox={`0 0 ${compact ? 240 : 800} 160`}
        role="img"
        aria-label={`${workout.name}: ${total} minutes. ${workout.blocks.map((block) => `${block.label}, ${block.minutes} minutes at ${block.intensity}% FTP`).join('; ')}`}
        preserveAspectRatio="none"
      >
        {!compact &&
          [50, 75, 100, 120].map((intensity) => (
            <g key={intensity}>
              <line
                x1="0"
                x2="800"
                y1={155 - intensity * scale}
                y2={155 - intensity * scale}
                className={`chart-grid ${intensity === 100 ? 'ftp-line' : ''}`}
              />
              <text
                x="-7"
                y={158 - intensity * scale}
                textAnchor="end"
                className="chart-tick"
              >
                {intensity}%
              </text>
            </g>
          ))}
        {workout.blocks.map((block, index) => {
          const width = ((compact ? 240 : 800) * block.minutes) / total;
          const x = offset;
          offset += width;
          return (
            <rect
              key={index}
              x={x + 1}
              y={155 - block.intensity * scale}
              width={Math.max(1, width - 2)}
              height={block.intensity * scale}
              rx={compact ? 2 : 3}
              className={`chart-block ${intensityCategory(block.intensity)}`}
            >
              <title>{`${block.label}: ${block.minutes} min at ${block.intensity}% FTP`}</title>
            </rect>
          );
        })}
      </svg>
      {!compact && (
        <div className="chart-axis">
          <span>0 min</span>
          <span>{Math.round(total / 2)} min</span>
          <span>{total} min</span>
        </div>
      )}
      {!compact && (
        <p className="chart-caption">
          Bar height shows target intensity as % of FTP.
          {ftp
            ? ` Power targets use your saved ${ftp} W FTP.`
            : ' Without FTP, use the effort cues below.'}
        </p>
      )}
    </div>
  );
}
export function Category({ workout }: { workout: Workout }) {
  return (
    <span className={`category ${workout.category}`}>
      <span />
      {WORKOUT_CATEGORIES[workout.category].label}
    </span>
  );
}
export function WorkoutTile({
  workout,
  onClick,
  source,
}: {
  workout: Workout;
  onClick: () => void;
  source?: string;
}) {
  return (
    <button className={`workout-tile ${workout.category}`} onClick={onClick}>
      <div className="tile-top">
        <Bike size={15} />
        <span>{formatMinutes(duration(workout))}</span>
      </div>
      <strong>{workout.name}</strong>
      <span className="tile-category">
        {WORKOUT_CATEGORIES[workout.category].label}
      </span>
      <WorkoutChart workout={workout} compact />
      <span className="tile-bottom">
        {source === 'manual' ? 'Scheduled ride' : 'Starter plan'}
        <ArrowUpRight size={14} />
      </span>
    </button>
  );
}
export function Modal({
  title,
  children,
  onClose,
}: {
  title: string;
  children: ReactNode;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const element = ref.current;
    const previous = document.activeElement;
    element?.showModal();
    return () => {
      element?.close();
      if (previous instanceof HTMLElement) previous.focus();
    };
  }, []);
  return (
    <dialog
      ref={ref}
      className="modal"
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      aria-label={title}
    >
      <div className="modal-header">
        <h2>{title}</h2>
        <button
          className="icon-button"
          onClick={onClose}
          aria-label="Close dialog"
        >
          <X size={20} />
        </button>
      </div>
      {children}
    </dialog>
  );
}
export function SaveMessage({ children }: { children: ReactNode }) {
  return (
    <div className="save-message" role="status">
      <Check size={16} />
      {children}
    </div>
  );
}
