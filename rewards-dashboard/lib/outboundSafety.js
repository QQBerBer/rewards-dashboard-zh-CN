"use strict";

const net = require("node:net");
const dns = require("node:dns").promises;

const BLOCKED_HOSTNAMES = new Set([
  "metadata",
  "metadata.google.internal",
  "metadata.goog",
  "metadata.azure.com",
  "metadata.tencentyun.com",
  "instance-data",
  "instance-data.ec2.internal",
  "metadata.oraclecloud.com",
]);

function normalizeHostname(hostname) {
  let host = String(hostname || "").trim().toLowerCase();
  if (host.startsWith("[") && host.endsWith("]")) host = host.slice(1, -1);
  if (host.endsWith(".")) host = host.slice(0, -1);
  return host;
}

function ipv4ToInt(ip) {
  const parts = ip.split(".");
  if (parts.length !== 4 || parts.some((part) => !/^\d{1,3}$/.test(part))) return null;
  const nums = parts.map(Number);
  if (nums.some((n) => n < 0 || n > 255)) return null;
  return ((nums[0] << 24) | (nums[1] << 16) | (nums[2] << 8) | nums[3]) >>> 0;
}

function isBlockedIpv4(ip) {
  const value = ipv4ToInt(ip);
  if (value === null) return false;
  const first = (value >>> 24) & 0xff;
  const second = (value >>> 16) & 0xff;
  if (first === 0) return true; // 0.0.0.0/8
  if (first === 255 && second === 255) return true; // broadcast
  if (first === 169 && second === 254) return true; // link-local / cloud metadata
  if (ip === "100.100.100.200") return true; // Alibaba Cloud metadata
  if (ip === "192.0.0.192") return true; // Oracle Cloud metadata
  return false;
}

function extractMappedIpv4(ip) {
  const dotted = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(ip);
  if (dotted) return dotted[1];
  const hex = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/i.exec(ip);
  if (hex) {
    const hi = parseInt(hex[1], 16);
    const lo = parseInt(hex[2], 16);
    return `${(hi >>> 8) & 255}.${hi & 255}.${(lo >>> 8) & 255}.${lo & 255}`;
  }
  return null;
}

function isBlockedIpv6(ip) {
  const lower = ip.toLowerCase().split("%")[0];
  if (lower === "::" || lower === "::1") return lower === "::";
  const mapped = extractMappedIpv4(lower);
  if (mapped && isBlockedIpv4(mapped)) return true;
  const firstHextet = lower.split(":")[0];
  if (/^fe[89ab][0-9a-f]$/.test(firstHextet)) return true; // fe80::/10 link-local
  if (lower === "fd00:ec2::254" || lower.startsWith("fd00:ec2::")) return true; // AWS IMDSv2 IPv6
  return false;
}

function isBlockedIp(ip) {
  const clean = String(ip || "").split("%")[0];
  const family = net.isIP(clean);
  if (family === 4) return isBlockedIpv4(clean);
  if (family === 6) return isBlockedIpv6(clean);
  return false;
}

function isBlockedHostname(hostname) {
  const host = normalizeHostname(hostname);
  if (!host) return false;
  if (net.isIP(host)) return isBlockedIp(host);
  if (BLOCKED_HOSTNAMES.has(host)) return true;
  if (host.endsWith(".metadata.google.internal")) return true;
  return false;
}

function isBlockedAddress(address) {
  return isBlockedIp(address);
}

function assertSafeOutboundHost(hostname) {
  if (isBlockedHostname(hostname)) {
    const error = new Error(`已拦截指向内网元数据或链路本地地址的主机：${hostname}`);
    error.code = "BLOCKED_OUTBOUND_HOST";
    throw error;
  }
}

function assertSafeOutboundUrl(value) {
  let url;
  try {
    url = new URL(String(value));
  } catch {
    const error = new Error("地址格式无效。");
    error.code = "BLOCKED_OUTBOUND_HOST";
    throw error;
  }
  if (!["http:", "https:"].includes(url.protocol)) {
    const error = new Error("仅允许 http 或 https 地址。");
    error.code = "BLOCKED_OUTBOUND_HOST";
    throw error;
  }
  assertSafeOutboundHost(url.hostname);
  return url;
}

async function resolveSafeHostAddress(hostname) {
  const host = normalizeHostname(hostname);
  if (!host) return null;
  if (net.isIP(host)) {
    assertSafeOutboundHost(host);
    return { addresses: [{ address: host, family: net.isIP(host) }] };
  }
  if (isBlockedHostname(host)) assertSafeOutboundHost(host);
  let results;
  try {
    results = await dns.lookup(host, { all: true, verbatim: true });
  } catch {
    return null; // DNS failure is handled by the real connection attempt.
  }
  if (!Array.isArray(results) || results.length === 0) return null;
  for (const result of results) {
    if (isBlockedAddress(result.address)) {
      const error = new Error(`已拦截解析到内网元数据或链路本地地址的主机：${host}`);
      error.code = "BLOCKED_OUTBOUND_HOST";
      throw error;
    }
  }
  return { addresses: results.map((result) => ({ address: result.address, family: result.family })) };
}

async function assertSafeResolvedHost(hostname) {
  await resolveSafeHostAddress(hostname);
}

module.exports = {
  assertSafeOutboundHost,
  assertSafeOutboundUrl,
  assertSafeResolvedHost,
  resolveSafeHostAddress,
  isBlockedHostname,
  isBlockedAddress,
};
