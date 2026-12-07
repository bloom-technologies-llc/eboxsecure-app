/**
 * Base URL of the EboxSecure web app (client-web) for this build.
 *
 * EXPO_PUBLIC_API_URL is set per build profile in eas.json (app-qa for
 * qa/preview, app for production); falls back to QA, matching trpc/react.tsx.
 */
export const WEB_BASE_URL = (
  process.env.EXPO_PUBLIC_API_URL ?? "https://app-qa.eboxsecure.com"
).replace(/\/+$/, "");

/** Absolute URL to a client-web path, e.g. webUrl("/settings/subscription"). */
export const webUrl = (path = "") => `${WEB_BASE_URL}${path}`;
