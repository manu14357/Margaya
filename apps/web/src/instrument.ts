const dsn = import.meta.env.VITE_SENTRY_DSN ?? "";

// Start only with a real DSN, which is a URL. env.sh fills the
// "MARGAYA_SENTRY_DSN" placeholder at container start, with "" when unset.
// Vite inlines the placeholder, so the minifier folds away checks it can
// decide from it (such as `dsn &&`); this test survives into the build.
// The SDK, with tracing and session replay, loads only then: imported up
// front it was the largest part of every first page load.
// Not on the pages a supplier or customer opens by link: reports and replays carry the
// page address, and theirs holds the link's secret.
const onLinkPage =
  /^\/(supplier-quote|order-confirmation|quote|order-status|service-status|service-estimate|customer-portal|scar)\//.test(
    window.location.pathname,
  ) ||
  // The supplier portal: its invite address holds a token, and its pages a
  // supplier's own orders.
  /^\/supplier-portal(\/|$)/.test(window.location.pathname);
if (/^https?:\/\//.test(dsn) && !onLinkPage) {
  import("./sentry")
    .then(({ initSentry }) => initSentry(dsn))
    // Reporting is best effort: a failed load must not become an app error.
    .catch(() => {});
}
