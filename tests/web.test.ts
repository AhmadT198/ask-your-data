// The small web helpers that stand between a request and the core.
import { describe, expect, it } from "vitest";
import { isServiceError } from "@/core/llm/chain";
import { networkKey } from "@/core/limits/limits";
import { asOutage, BusyError } from "@/core/db/pools";
import { sameOrigin, storable, ticketId } from "@/lib/http";
import { APICallError } from "ai";

describe("ticket ids from the URL", () => {
  it("accepts only whole numbers Postgres's integer can hold", () => {
    expect(ticketId("1205")).toBe(1205);
    expect(ticketId("2147483647")).toBe(2147483647);
    for (const bad of ["2147483648", "3000000000", "99999999999999999999", "9007199254740991", "0", "-1", "1e3", "1.5", "01", "NaN", "..%2F", ""]) expect(ticketId(bad)).toBeNull();
  });
});

describe("network keys for limits", () => {
  it("an IPv6 /64 is one network, however it is written", () => {
    expect(networkKey("2001:db8:1:2:aaaa::1")).toBe("2001:db8:1:2::/64");
    expect(networkKey("2001:0db8:0001:0002:ffff:ffff:ffff:ffff")).toBe("2001:db8:1:2::/64");
    expect(networkKey("2001:db8::1")).toBe("2001:db8:0:0::/64");
    expect(networkKey("::1")).toBe("0:0:0:0::/64");
  });
  it("IPv4 is kept whole, and no address shares one bucket", () => {
    expect(networkKey("203.0.113.9")).toBe("203.0.113.9");
    expect(networkKey(undefined)).toBe("unknown");
  });
});

describe("same-origin check", () => {
  const req = (h: Record<string, string>) => new Request("http://demo.local/api/x", { method: "POST", headers: { host: "demo.local", ...h } });
  it("refuses another site, a null origin and cross-site fetches", () => {
    expect(sameOrigin(req({ origin: "https://evil.example" }))).toBe(false);
    expect(sameOrigin(req({ origin: "http://demo.local.evil.example" }))).toBe(false);
    expect(sameOrigin(req({ origin: "null" }))).toBe(false);
    expect(sameOrigin(req({ "sec-fetch-site": "cross-site" }))).toBe(false);
  });
  it("allows its own pages and non-browser clients", () => {
    expect(sameOrigin(req({ origin: "http://demo.local", "sec-fetch-site": "same-origin" }))).toBe(true);
    expect(sameOrigin(req({}))).toBe(true);
  });
});

describe("text Postgres can store", () => {
  it("drops NUL and repairs unpaired surrogates", () => {
    expect(storable("a\u0000b")).toBe("ab");
    expect(storable("x\ud800y")).toBe("x�y");
    expect(storable("café 👋")).toBe("café 👋");
  });
});

describe("outages versus answers", () => {
  it("a revoked key, a withdrawn model or a timeout moves to the next model; a bad request doesn't", () => {
    const e = (s: number) => new APICallError({ message: `HTTP ${s}`, url: "x", requestBodyValues: {}, statusCode: s });
    for (const s of [401, 403, 404, 408, 429, 500, 503]) expect(isServiceError(e(s))).toBe(true);
    for (const s of [400, 422]) expect(isServiceError(e(s))).toBe(false);
    expect(isServiceError(new APICallError({ message: "API key not valid. Please pass a valid API key.", url: "x", requestBodyValues: {}, statusCode: 400 }))).toBe(true);
  });
  it("a refused or lost database connection is an outage; a SQL error is not", () => {
    const refused = Object.assign(new Error("connect ECONNREFUSED"), { code: "ECONNREFUSED" });
    expect(asOutage(refused)).toBeInstanceOf(BusyError);
    expect(asOutage(new AggregateError([refused]))).toBeInstanceOf(BusyError);
    expect(asOutage(Object.assign(new Error("too many connections"), { code: "53300" }))).toBeInstanceOf(BusyError);
    const sqlError = Object.assign(new Error("syntax error"), { code: "42601" });
    expect(asOutage(sqlError)).toBe(sqlError);
  });
});

describe("health check", () => {
  it("answers with a real database query and no secret", async () => {
    const { GET } = await import("@/app/api/health/route");
    try {
      const res = await GET();
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ ok: true });
    } finally { await (await import("@/core/db/pools")).closePools(); }
  });
});

describe("daily cleanup cron", () => {
  it("runs only with the cron secret", async () => {
    const { vi } = await import("vitest");
    vi.resetModules();
    vi.stubEnv("CRON_SECRET", "c".repeat(40));
    const { GET } = await import("@/app/api/cron/cleanup/route");
    try {
      const call = (auth?: string) => GET(new Request("http://x/api/cron/cleanup", { headers: auth ? { authorization: auth } : {} }));
      expect((await call()).status).toBe(401);
      expect((await call("Bearer wrong")).status).toBe(401);
      expect((await call(`Bearer ${"c".repeat(39)}d`)).status).toBe(401);
      const ok = await call(`Bearer ${"c".repeat(40)}`);
      expect(ok.status).toBe(200);
      expect(typeof (await ok.json()).deleted).toBe("number");
    } finally { await (await import("@/core/db/pools")).closePools(); vi.unstubAllEnvs(); vi.resetModules(); }
  });
});
