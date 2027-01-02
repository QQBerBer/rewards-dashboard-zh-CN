"use strict";

const http = require("node:http");
const https = require("node:https");
const { URL } = require("node:url");
const { credentialRedactor } = require("./redact");
const { assertSafeOutboundUrl, resolveSafeHostAddress } = require("./outboundSafety");

const DEFAULT_TIMEOUT_MS = 10000;

class ApiError extends Error {
  constructor(message, { statusCode = null, body = null } = {}) {
    super(message);
    this.name = "ApiError";
    this.statusCode = statusCode;
    this.body = body; // parsed JSON error body from the API, when it sent one
  }
}

function pinnedLookup(pin) {
  if (!pin || !Array.isArray(pin.addresses) || pin.addresses.length === 0) return undefined;
  return (_hostname, options, callback) => {
    const cb = typeof options === "function" ? options : callback;
    const opts = typeof options === "object" && options ? options : {};
    if (opts.all) {
      return cb(null, pin.addresses);
    }
    const first = pin.addresses[0];
    return cb(null, first.address, first.family);
  };
}

class ControlApiClient {
  constructor({ baseUrl, token }) {
    this.baseUrl = String(baseUrl || "").replace(/\/+$/, "");
    this.token = token || null;
    this.redact = credentialRedactor(this.token);
  }

  _target(pathAndQuery) {
    const target = new URL(this.baseUrl + pathAndQuery);
    assertSafeOutboundUrl(target.href);
    return target;
  }

  async _prepareTarget(pathAndQuery) {
    const target = this._target(pathAndQuery);
    // 先解析并校验，再把同一个 IP 固定给底层 socket，避免校验后 DNS 被换成元数据地址。
    const pin = await resolveSafeHostAddress(target.hostname);
    return { target, lookup: pinnedLookup(pin) };
  }

  _headers(extra) {
    const headers = { Accept: "application/json", ...extra };
    if (this.token) headers.Authorization = `Bearer ${this.token}`;
    return headers;
  }

  _wrapTargetError(e) {
    if (e && e.code === "BLOCKED_OUTBOUND_HOST") return new ApiError(e.message);
    return new ApiError(`控制 API 地址无效：${this.redact(e.message)}`);
  }

  async request(
    method,
    pathAndQuery,
    { body = null, timeoutMs = DEFAULT_TIMEOUT_MS } = {},
  ) {
    let prepared;
    try {
      prepared = await this._prepareTarget(pathAndQuery);
    } catch (e) {
      throw this._wrapTargetError(e);
    }
    const { target, lookup } = prepared;
    return new Promise((resolve, reject) => {
      const payload =
        body == null ? null : Buffer.from(JSON.stringify(body), "utf8");
      const headers = this._headers(
        payload
          ? {
            "Content-Type": "application/json",
            "Content-Length": payload.length,
          }
          : {},
      );
      const lib = target.protocol === "https:" ? https : http;
      const options = { method, headers, timeout: timeoutMs };
      if (lookup) options.lookup = lookup;

      const req = lib.request(target, options, (res) => {
        const chunks = [];
        res.on("data", (c) => chunks.push(c));
        res.on("end", () => {
          const text = Buffer.concat(chunks).toString("utf8");
          let parsed = null;
          if (text) {
            try {
              parsed = JSON.parse(text);
            } catch {
              parsed = null;
            }
          }
          if (parsed !== null) {
            try {
              parsed = this.redact(parsed);
            } catch {
              return reject(new ApiError("无法对控制 API 响应进行脱敏。"));
            }
          }
          const status = res.statusCode || 0;
          if (status >= 300) {
            const message = status >= 400
              ? ((parsed && (parsed.error || parsed.message)) ||
                this.redact(`控制 API ${target.pathname} 返回 ${status}`))
              : this.redact(`控制 API ${target.pathname} 返回重定向 ${status}，出于安全原因不跟随`);
            return reject(
              new ApiError(message, { statusCode: status, body: parsed }),
            );
          }
          resolve(parsed ?? {});
        });
        res.on("error", (err) => reject(new ApiError(this.redact(err.message))));
      });

      req.on("timeout", () =>
        req.destroy(new ApiError("控制 API 请求超时")),
      );
      req.on("error", (err) =>
        reject(err instanceof ApiError ? err : new ApiError(this.redact(err.message))),
      );
      if (payload) req.write(payload);
      req.end();
    });
  }

  get(p) {
    return this.request("GET", p);
  }
  post(p, body) {
    return this.request("POST", p, { body: body ?? {} });
  }
  put(p, body) {
    return this.request("PUT", p, { body });
  }
  patch(p, body) {
    return this.request("PATCH", p, { body });
  }

  async stream(pathAndQuery, { timeoutMs = DEFAULT_TIMEOUT_MS } = {}) {
    let prepared;
    try {
      prepared = await this._prepareTarget(pathAndQuery);
    } catch (e) {
      throw this._wrapTargetError(e);
    }
    const { target, lookup } = prepared;
    return new Promise((resolve, reject) => {
      const lib = target.protocol === "https:" ? https : http;
      const options = {
        method: "GET",
        headers: this._headers({ Accept: "*/*" }),
        timeout: timeoutMs,
      };
      if (lookup) options.lookup = lookup;
      const req = lib.request(target, options, (res) => {
        if ((res.statusCode || 0) >= 300) {
          res.resume();
          const status = res.statusCode || 0;
          return reject(
            new ApiError(
              this.redact(
                status < 400
                  ? `控制 API ${target.pathname} 返回重定向 ${status}，出于安全原因不跟随`
                  : `控制 API ${target.pathname} 返回 ${status}`,
              ),
              { statusCode: status },
            ),
          );
        }
        resolve(res);
      });
      req.on("timeout", () =>
        req.destroy(new ApiError("控制 API 请求超时")),
      );
      req.on("error", (err) =>
        reject(err instanceof ApiError ? err : new ApiError(this.redact(err.message))),
      );
      req.end();
    });
  }

  async sse({ replay = 200, lastEventId = null, signal = undefined } = {}) {
    const q = new URLSearchParams({ replay: String(replay) });
    let prepared;
    try {
      prepared = await this._prepareTarget(`/events?${q.toString()}`);
    } catch (e) {
      throw this._wrapTargetError(e);
    }
    const { target, lookup } = prepared;
    return this._openSse(target, lookup, { lastEventId, signal });
  }

  _openSse(target, lookup, { lastEventId, signal }) {
    return new Promise((resolve, reject) => {
      const headers = this._headers({
        Accept: "text/event-stream",
        "Cache-Control": "no-cache",
      });
      if (lastEventId != null) headers["Last-Event-ID"] = String(lastEventId);

      const lib = target.protocol === "https:" ? https : http;
      const options = { method: "GET", headers, timeout: DEFAULT_TIMEOUT_MS, signal };
      if (lookup) options.lookup = lookup;
      const req = lib.request(target, options, (res) => {
        req.setTimeout(0);
        if ((res.statusCode || 0) !== 200) {
          res.resume();
          return reject(
            new ApiError(`控制 API /events 返回 ${res.statusCode}`, {
              statusCode: res.statusCode,
            }),
          );
        }
        res.setEncoding("utf8");
        resolve({ req, res });
      });
      req.on("timeout", () =>
        req.destroy(new ApiError("控制 API 事件流超时")),
      );
      req.on("error", (err) =>
        reject(err instanceof ApiError ? err : new ApiError(this.redact(err.message))),
      );
      req.end();
    });
  }
}

function entryToDockerLine(entry) {
  if (!entry) return null;
  const line = entry.raw != null ? entry.raw : reconstructAppLine(entry);
  if (line == null) return null;
  return `${syntheticTs(entry)} ${line}`;
}

function syntheticTs(entry) {
  const base = entry.receivedAt || new Date().toISOString();
  if (entry.id == null) return base;
  const stem = base.endsWith("Z") ? base.slice(0, -1) : base;
  return `${stem}${String(entry.id).padStart(9, "0")}Z`;
}

function reconstructAppLine(entry) {
  if (!entry.parsed || !entry.title) return null;
  const appTime = entry.ts || "";
  const user = entry.user || "main";
  const level = (entry.level || "info").toUpperCase();
  const platform = entry.platform || "MAIN";
  return `[${appTime}] [${user}] [${level}] ${platform} [${entry.title}] ${entry.message || ""}`;
}

module.exports = { ControlApiClient, ApiError, entryToDockerLine };
