"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const net = require("node:net");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawn } = require("node:child_process");
const { ControlApiClient, ApiError } = require("../lib/apiClient");
const { Scheduler } = require("../lib/scheduler");
const { nextRun } = require("../lib/cron");

function freePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });
}

async function waitForHealth(port, authHeader, timeoutMs = 10000) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/api/health`, {
        headers: { Authorization: authHeader },
      });
      if (res.status === 200) return;
    } catch {}
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error("面板测试实例启动超时");
}

test("面板服务：安全头、本地图标、主题路径与登录限速", async (t) => {
  const port = await freePort();
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "rewards-dashboard-test-"));
  const auth = `Basic ${Buffer.from("tester:strong-pass-123").toString("base64")}`;
  const child = spawn(process.execPath, ["server.js"], {
    cwd: path.join(__dirname, ".."),
    env: {
      ...process.env,
      PORT: String(port),
      HOST: "127.0.0.1",
      DATA_DIR: dataDir,
      TZ: "Asia/Shanghai",
      DASHBOARD_USERNAME: "tester",
      DASHBOARD_PASSWORD: "strong-pass-123",
      CONTROL_API_URL: "http://127.0.0.1:1",
      POLL_MS: "60000",
    },
    stdio: "ignore",
  });
  t.after(() => {
    try { child.kill(); } catch {}
    try { fs.rmSync(dataDir, { recursive: true, force: true }); } catch {}
  });
  await waitForHealth(port, auth);

  const root = await fetch(`http://127.0.0.1:${port}/`, { headers: { Authorization: auth } });
  assert.equal(root.status, 200);
  assert.match(root.headers.get("content-security-policy"), /default-src 'self'/);
  assert.doesNotMatch(root.headers.get("content-security-policy"), /unpkg|jsdelivr/);
  assert.equal(root.headers.get("x-frame-options"), "DENY");
  assert.equal(root.headers.get("x-content-type-options"), "nosniff");
  assert.equal(root.headers.get("referrer-policy"), "no-referrer");
  const html = await root.text();
  assert.match(html, /\/vendor\/phosphor\/style\.css/);
  assert.doesNotMatch(html, /unpkg\.com/);

  const css = await fetch(`http://127.0.0.1:${port}/vendor/phosphor/style.css`, { headers: { Authorization: auth } });
  assert.equal(css.status, 200);
  const font = await fetch(`http://127.0.0.1:${port}/vendor/phosphor/Phosphor.woff2`, { headers: { Authorization: auth } });
  assert.equal(font.status, 200);
  assert.ok((await font.arrayBuffer()).byteLength > 50000);

  const theme = await fetch(`http://127.0.0.1:${port}/themes/defaultTheme.ts`, { headers: { Authorization: auth } });
  assert.equal(theme.status, 200);
  const traversal = await fetch(`http://127.0.0.1:${port}/themes/..%2F..%2Fserver.ts`, { headers: { Authorization: auth } });
  assert.equal(traversal.status, 403);

  const wrongAuth = `Basic ${Buffer.from("tester:wrong-password").toString("base64")}`;
  for (let i = 0; i < 5; i += 1) {
    const res = await fetch(`http://127.0.0.1:${port}/api/health`, { headers: { Authorization: wrongAuth } });
    assert.equal(res.status, 401);
  }
  const locked = await fetch(`http://127.0.0.1:${port}/api/health`, { headers: { Authorization: auth } });
  assert.equal(locked.status, 429);
  assert.ok(Number(locked.headers.get("retry-after")) > 0);
});

test("控制 API 客户端固定解析地址并拒绝重定向", async (t) => {
  let lastHost = null;
  const server = http.createServer((req, res) => {
    lastHost = req.headers.host;
    if (req.url === "/redirect") {
      res.writeHead(302, { Location: "http://169.254.169.254/latest/meta-data" });
      res.end();
      return;
    }
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ ok: true, host: req.headers.host }));
  });
  await new Promise((resolve) => server.listen(0, resolve));
  t.after(() => server.close());
  const { port } = server.address();
  const client = new ControlApiClient({ baseUrl: `http://localhost:${port}`, token: "test-token" });

  const ok = await client.get("/health");
  assert.equal(ok.ok, true);
  assert.equal(lastHost, `localhost:${port}`);
  await assert.rejects(
    () => client.get("/redirect"),
    (err) => err instanceof ApiError && err.statusCode === 302 && /重定向/.test(err.message),
  );
});

test("定时计划随机偏移可配置并校验范围", () => {
  const originalRandom = Math.random;
  Math.random = () => 0.5;
  const store = {
    getSchedule: () => ({ enabled: true, cron: "0 9 * * *", randomOffsetMinutes: 15 }),
    setSchedule: () => {},
  };
  const scheduler = new Scheduler({ client: { post: async () => ({}) }, store });
  try {
    scheduler.init();
    const state = scheduler.get();
    assert.equal(state.randomOffsetMinutes, 15);
    const base = nextRun("0 9 * * *", new Date());
    const diff = scheduler.nextRunAt.getTime() - base.getTime();
    assert.ok(diff >= 0 && diff <= 15 * 60 * 1000 + 2000, `offset diff=${diff}`);
    assert.throws(() => scheduler.set({ randomOffsetMinutes: 61 }), /0 到 60/);
    scheduler.set({ randomOffsetMinutes: 0 });
    const base2 = nextRun("0 9 * * *", new Date());
    assert.ok(Math.abs(scheduler.nextRunAt.getTime() - base2.getTime()) < 2000);
  } finally {
    scheduler.stop();
    Math.random = originalRandom;
  }
});
