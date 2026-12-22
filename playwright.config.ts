import { defineConfig } from "@playwright/test";

// The browser tests run the built app the way the public demo does, without a model key: saved answers, and
// custom questions that find no model.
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
    env: { AI_MODE: "public", NVIDIA_API_KEY: "", GOOGLE_API_KEY: "", OPENROUTER_API_KEY: "", REDIS_PREFIX: `ayd-e2e-${Date.now().toString(36)}` },
  },
});
