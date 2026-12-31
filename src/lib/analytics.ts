// Flow 2.0 GA4 funnel events.
// Privacy rule: never send prompts, email addresses, display names, or user IDs.
type EventParams = Record<string, string | number | boolean | undefined>;

declare global {
  interface Window {
    gtag?: (...args: unknown[]) => void;
  }
}

const UTM_KEYS = ["utm_source", "utm_medium", "utm_campaign"] as const;
const UTM_STORAGE_KEY = "flow2_utm_attribution";

function attribution(): EventParams {
  if (typeof window === "undefined") return {};
  const params = new URLSearchParams(window.location.search);
  const current: EventParams = {};
  for (const key of UTM_KEYS) {
    const value = params.get(key)?.trim().slice(0, 100);
    if (value) current[key] = value;
  }
  try {
    if (Object.keys(current).length > 0) {
      window.sessionStorage.setItem(UTM_STORAGE_KEY, JSON.stringify(current));
      return current;
    }
    const saved = window.sessionStorage.getItem(UTM_STORAGE_KEY);
    return saved ? (JSON.parse(saved) as EventParams) : {};
  } catch {
    return current;
  }
}

export function trackEvent(name: string, params: EventParams = {}) {
  if (typeof window === "undefined" || typeof window.gtag !== "function") return;
  const clean = Object.fromEntries(
    Object.entries({ page_path: window.location.pathname, ...attribution(), ...params }).filter(
      ([, value]) => value !== undefined && value !== "",
    ),
  );
  window.gtag("event", name, clean);
}
