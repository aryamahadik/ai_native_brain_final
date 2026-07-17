import './RouteFallback.css';

/**
 * Lightweight fallback shown while a lazy route chunk loads. Deliberately
 * minimal and background-transparent so it reads over whichever page background
 * is currently painted, and never flashes a jarring full-page skeleton.
 */
export function RouteFallback() {
  return (
    <div className="route-fallback" role="status" aria-label="Loading">
      <span className="route-fallback__dot" />
    </div>
  );
}
