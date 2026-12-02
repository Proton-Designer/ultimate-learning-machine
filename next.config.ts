import type { NextConfig } from "next";
import { SECURITY_HEADERS, SECURITY_HEADERS_SOURCE } from "./lib/security/headers";

const nextConfig: NextConfig = {
  // Next adds "X-Powered-By: Next.js" by default; it tells an outsider what the app runs on and helps nobody.
  poweredByHeader: false,
  async headers() {
    return [{ source: SECURITY_HEADERS_SOURCE, headers: SECURITY_HEADERS.map((h) => ({ ...h })) }];
  },
};

export default nextConfig;
