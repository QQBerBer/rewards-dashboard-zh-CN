"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  assertSafeOutboundUrl,
  isBlockedHostname,
  isBlockedAddress,
} = require("../lib/outboundSafety");

test("拦截云元数据与链路本地地址", () => {
  for (const host of [
    "169.254.169.254",
    "metadata.google.internal",
    "100.100.100.200",
    "192.0.0.192",
    "fd00:ec2::254",
    "fe80::1",
    "::ffff:169.254.169.254",
  ]) {
    assert.equal(isBlockedHostname(host), true, `应拦截 ${host}`);
  }
  assert.equal(isBlockedAddress("169.254.169.254"), true);
  assert.throws(() => assertSafeOutboundUrl("http://169.254.169.254/latest/meta-data"), /拦截/);
  assert.throws(() => assertSafeOutboundUrl("http://metadata.google.internal/computeMetadata/v1"), /拦截/);
});

test("保留本机、Docker 服务名与常规私网控制 API 地址", () => {
  for (const url of [
    "http://127.0.0.1:3010",
    "http://localhost:3010",
    "http://microsoft-rewards-script:3010",
    "http://192.168.1.20:3010",
    "http://10.0.0.5:8890",
  ]) {
    assert.doesNotThrow(() => assertSafeOutboundUrl(url), `不应拦截 ${url}`);
  }
});
