import type { HandleClientError } from '@sveltejs/kit';
import { env } from '$env/dynamic/public';

// The Sentry SDK is most of the entry chunk, so it loads only when the
// server has PUBLIC_SENTRY_DSN set; without one it used to ship and init
// with `dsn: undefined` and report nothing. (It was read from
// import.meta.env, which only exposes VITE_-prefixed vars, so it was
// never set on the client.)
const dsn: string | undefined = env.PUBLIC_SENTRY_DSN || undefined;

type SentryModule = typeof import('@sentry/sveltekit');
const sentry: Promise<SentryModule> | null = dsn
  ? import('@sentry/sveltekit').then((Sentry) => {
      Sentry.init({ dsn, tracesSampleRate: import.meta.env.PROD ? 0.1 : 0 });
      return Sentry;
    })
  : null;

/** SvelteKit's default client handleError (log it), plus a Sentry report
 *  when the SDK is loaded. Returns nothing, so the error page gets the
 *  default message as before. */
export const handleError: HandleClientError = ({ error }) => {
  console.error(error);
  void sentry?.then((Sentry) => Sentry.captureException(error));
};
