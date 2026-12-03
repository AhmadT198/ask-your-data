import { defineConfig } from "@playwright/test";

// The browser tests run the built app in recorded mode: what public visitors get, and no model keys needed.
export default defineConfig({
  testDir: "e2e",
  timeout: 60_000,
  fullyParallel: false,
  retries: 0,
  reporter: [["list"]],
  use: { baseURL: "http://localhost:3020", trace: "retain-on-failure" },
  webServer: {
    command: "pnpm start -p 3020",
    url: "http://localhost:3020",
    reuseExistingServer: false,
    env: { AI_MODE: "recorded", REDIS_PREFIX: `ayd-e2e-${Date.now().toString(36)}` },
  },
});
