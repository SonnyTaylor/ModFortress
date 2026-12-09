/**
 * Host platform, for the handful of labels that name an OS feature.
 *
 * The webview's user agent is the only thing the frontend can read without an
 * extra IPC round trip, and it is reliable for this: WebView2 reports `Windows`,
 * WKWebView reports `Macintosh`, and WebKitGTK reports `Linux`.
 */

const agent =
  typeof navigator === "undefined" ? "" : navigator.userAgent.toLowerCase();

export const isWindows = agent.includes("windows");
export const isMac = !isWindows && (agent.includes("macintosh") || agent.includes("mac os x"));
export const isLinux = !isWindows && !isMac && agent.includes("linux");

/** What "open this folder" is called on the current platform. */
export const revealLabel = isWindows
  ? "Reveal in Explorer"
  : isMac
    ? "Reveal in Finder"
    : "Show in file manager";

/** Short form, for a tooltip on an icon-only button. */
export const revealShortLabel = isWindows
  ? "Reveal"
  : isMac
    ? "Reveal in Finder"
    : "Show in file manager";
