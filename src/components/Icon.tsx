type IconName = "layout-dashboard" | "users-round" | "calendar-search" | "hospital" | "shield-check"
  | "log-out" | "refresh-cw" | "chevron-right" | "chevron-left" | "arrow-right" | "clock-3"
  | "clipboard-list" | "circle-check-big" | "circle-x" | "search" | "x" | "arrow-up-down"
  | "eye" | "eye-off" | "file-check-2" | "list-filter" | "rotate-ccw" | "calendar-days"
  | "user-round" | "circle-alert" | "menu" | "check" | "octagon-alert" | "loader-circle" | "list-restart";

export function Icon({name, size = 18, className = ""}: {name: IconName; size?: number; className?: string}) {
  return (
    <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none"
      stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"
      className={`shrink-0 ${className}`}>
      <use href={`/lucide.svg#${name}`} />
    </svg>
  );
}
