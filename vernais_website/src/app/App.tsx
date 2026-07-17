import { ErrorBoundary } from '@/components/ErrorBoundary/ErrorBoundary';
import { AppRoutes } from './routes';

/**
 * Application composition root. Kept thin on purpose — global providers and
 * analytics wrappers belong here as the site grows. The error boundary catches
 * render/lazy-load failures so a stale deploy degrades to a reload prompt
 * instead of a blank screen.
 */
export default function App() {
  return (
    <ErrorBoundary>
      <AppRoutes />
    </ErrorBoundary>
  );
}
