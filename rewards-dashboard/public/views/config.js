import * as U from "../util.js";
import { findGoal, withGoal, goalAction, goalButtonLabel } from "../pointsGoal.js";

const REDACTED = "***REDACTED***";

let rootEl = null;
let loaded = null; // the config exactly as the API returned it
let drift = null; // { addedKeys, upToDate } from GET /api/config/diff, or null if unknown
let scriptVersion = null;
let editorBaseline = "";
let pendingWrites = 0;
let configLoadSequence = 0;
let context = null;
let allConfigGroups = [];

function configApi() {
  return context.api.forServer(context.selectedServer());
}

function renderAllConfigs() {
  const host = U.$("#configAllServers", rootEl);
  if (!host) return;
  if (!allConfigGroups.length) {
    host.innerHTML = '<p class="empty-note">尚未配置已启用的服务器。</p>';
    return;
  }
  host.innerHTML = `<p class="hint">“全部服务器”仅以只读方式显示脱敏后的配置。请选择一台服务器来编辑其设置。</p>${allConfigGroups.map(({ server, config, drift: serverDrift, error, driftError }) => `
    <section class="panel">
      <div class="panel-head">
        <h2>${U.escapeHtml(server.name)}</h2>
        <button type="button" class="btn btn-small" data-manage-config="${U.escapeAttr(server.id)}">管理配置</button>
      </div>
      ${error ? `<p class="notice notice--warn">${U.escapeHtml(error)}</p>` : `
        ${serverDrift && !serverDrift.upToDate && serverDrift.addedKeys?.length
          ? `<p class="notice notice--warn">配置有更新：新增了 ${serverDrift.addedKeys.length} 个字段。</p>`
          : ""}
        ${driftError ? `<p class="notice notice--warn">${U.escapeHtml(driftError)}</p>` : ""}
        <details>
          <summary>查看脱敏配置</summary>
          <pre class="diag-pre">${U.escapeHtml(JSON.stringify(config, null, 2))}</pre>
        </details>`}
    </section>`).join("")}`;
  host.querySelectorAll("button[data-manage-config]").forEach((button) =>
    button.addEventListener("click", () => {
      context.selectServer(button.dataset.manageConfig);
      location.reload();
    }),
  );
}

const isPlainObject = (v) =>
  v !== null && typeof v === "object" && !Array.isArray(v);

// Human-readable name + description for every known boolean config path,
// grouped for display. Descriptions are copied verbatim from the README's
// "Configuration Options" tables (same wording, so the two stay in sync).
// Labels are ours (the README doesn't provide separate display names) - a
// few README descriptions just restate the setting name (e.g. "Claim bonus
// points" / "Proxy query engine requests"), so label and description read
// the same for those; that's expected, not a bug. Anything present in
// config.json but not listed here at all (e.g. a brand-new option from an
// update the dashboard hasn't caught up with yet) still renders - just with
// a name derived from its path and no description - under a trailing
// "Other settings" group, so the toggle grid never silently drops a real
// setting.
const TOGGLE_GROUPS = [
  {
    title: "核心",
    fields: {
      headless: {
        label: "无头浏览器",
        desc: "不显示浏览器窗口运行",
      },
      continueOnBotWarning: {
        label: "机器人警告后继续",
        desc: "即使出现 Microsoft 机器人评分警告也继续运行（不推荐）",
        v5Only: true,
      },
      contintueOnBotWarning: {
        label: "机器人警告后继续（旧版拼写）",
        desc: "即使出现 Microsoft 机器人评分警告也继续运行（不推荐）",
        v4Only: true,
      },
      errorDiagnostics: {
        label: "错误诊断",
        desc: "将错误和未知登录页面的诊断信息保存到 diagnostics/ 目录",
      },
      ensureStreakProtection: {
        label: "确保连续记录保护",
        desc: "确保连续记录保护处于启用状态",
      },
      autoClaimPunchcardRewards: {
        label: "自动领取打卡奖励",
        desc: "自动领取已完成的打卡奖励",
      },
      skipNonPointTasks: {
        label: "跳过无积分任务",
        desc: "跳过不奖励积分的任务",
      },
      searchOnBingLocalQueries: {
        label: "ExploreOnBing 使用本地查询",
        desc: "ExploreOnBing 使用本地查询列表",
      },
    },
  },
  {
    title: "执行任务",
    fields: {
      "workers.doDailySet": {
        label: "每日任务",
        desc: "完成每日任务",
      },
      "workers.doClaimBonusPoints": {
        label: "领取奖励积分",
        desc: "领取奖励积分",
      },
      "workers.doMorePromotions": {
        label: "更多活动",
        desc: '完成“更多活动”',
      },
      "workers.doPunchCards": {
        label: "打卡任务",
        desc: "完成打卡任务",
      },
      "workers.doAppPromotions": {
        label: "应用推广",
        desc: "完成应用推广任务",
      },
      "workers.doDesktopAppQuests": {
        label: "桌面应用周任务",
        desc: "完成桌面版 Rewards 应用的每周专属任务（每周最多 70 积分）",
      },
      "workers.doDesktopSearch": {
        label: "桌面搜索",
        desc: "执行桌面搜索",
      },
      "workers.doMobileSearch": {
        label: "移动搜索",
        desc: "执行移动搜索",
      },
      "workers.doBonusSearches": {
        label: "额外搜索",
        desc: "在达到上限后继续刷额外搜索",
      },
      "workers.doDailyCheckIn": {
        label: "每日签到",
        desc: "完成每日签到",
      },
      "workers.doReadToEarn": {
        label: "阅读赚积分",
        desc: "完成“阅读赚积分”",
      },
      "workers.doActivateSearchPerk": {
        label: "激活搜索加成",
        desc: '出现“再搜索 N 次”加成时激活（在每日任务后执行）',
      },
      "workers.doVisualSearch": {
        label: "视觉搜索",
        desc: "激活视觉搜索连续记录并执行视觉搜索",
      },
    },
  },
  {
    title: "活动",
    fields: {
      "activities.urlReward": {
        label: "链接奖励",
        desc: "完成链接奖励活动",
      },
      "activities.searchOnBing": {
        label: "ExploreOnBing",
        desc: "完成 ExploreOnBing 任务",
      },
    },
  },
  {
    title: "搜索设置",
    fields: {
      "searchSettings.scrollRandomResults": {
        label: "随机滚动结果",
        desc: "在搜索结果页随机滚动",
      },
      "searchSettings.clickRandomResults": {
        label: "随机点击结果",
        desc: "随机点击搜索结果链接",
      },
      "searchSettings.runOnZeroPoints": {
        label: "零积分时仍运行",
        desc: "即使没有剩余搜索积分也执行搜索",
      },
      "searchSettings.useAccountLocale": {
        label: "使用账号语言环境",
        desc: "构建搜索查询时使用各账号自身的语言环境",
        v5Only: true,
      },
      "searchSettings.parallelSearching": {
        label: "并行搜索",
        desc: "并行执行搜索",
      },
      "searchSettings.clusterSearch": {
        label: "聚合搜索",
        desc: "将每个主题与 Bing 建议词聚合搜索",
      },
    },
  },
  {
    title: "实验性功能",
    fields: {
      "experimental.apiSearch": {
        label: "API 搜索",
        desc: "通过 HTTP 执行 Bing 搜索，而不是驱动浏览器页面",
        v4Only: true,
      },
      "experimental.apiSearchOnBing": {
        label: "API ExploreOnBing",
        desc: "通过 HTTP 而不是浏览器完成 ExploreOnBing 任务",
        v4Only: true,
      },
      "experimental.blockMedia": {
        label: "阻止媒体加载",
        desc: "阻止浏览器的图片和媒体请求以减少流量",
      },
      "experimental.edgeBrowsing": {
        label: "Edge 浏览",
        desc: "以后台 HTTP 任务上报 30 分钟 Edge 浏览活动",
      },
      "experimental.browserSearchApiReport": {
        label: "浏览器搜索 API 上报",
        desc: "在浏览器搜索后，每个账号额外发送一次实验性 API 搜索",
        v5Only: true,
      },
    },
  },
  {
    title: "日志",
    fields: {
      debugLogs: {
        label: "调试日志",
        desc: "启用调试日志",
      },
      "consoleLogFilter.enabled": {
        label: "控制台日志筛选",
        desc: "启用控制台日志筛选",
      },
    },
  },
  {
    title: "代理",
    fields: {
      "proxy.queryEngine": {
        label: "代理查询引擎请求",
        desc: "代理查询引擎请求",
      },
      "proxy.ignoreCertificateErrors": {
        label: "忽略证书错误",
        desc: "为抓包代理禁用浏览器 TLS 证书校验",
      },
    },
  },
  {
    title: "Webhook 通知",
    fields: {
      "webhook.discord.enabled": {
        label: "Discord Webhook",
        desc: "启用 Discord Webhook",
      },
      "webhook.telegram.enabled": {
        label: "Telegram Webhook",
        desc: "启用 Telegram Webhook",
      },
      "webhook.ntfy.enabled": {
        label: "ntfy Webhook",
        desc: "启用 ntfy 通知",
      },
      "webhook.webhookLogFilter.enabled": {
        label: "Webhook 日志筛选",
        desc: "启用 Webhook 日志筛选",
      },
    },
  },
];

const TOGGLE_META = {};
for (const group of TOGGLE_GROUPS) {
  for (const [path, meta] of Object.entries(group.fields)) {
    TOGGLE_META[path] = { ...meta, group: group.title };
  }
}
const OTHER_GROUP_TITLE = "其他设置";
const TOGGLE_GROUP_ORDER = [
  ...TOGGLE_GROUPS.map((g) => g.title),
  OTHER_GROUP_TITLE,
];

function majorVersion() {
  const match = /^v?(\d+)/i.exec(String(scriptVersion || ""));
  return match ? Number(match[1]) : null;
}

function compatibilityLabel(def) {
  if (def?.v5Only) return "仅 v5";
  if (def?.v4Only) return "仅 v4";
  return "";
}

function isVersionDisabled(def) {
  const major = majorVersion();
  if (major == null) return Boolean(def?.v5Only || def?.v4Only);
  return Boolean((def?.v5Only && major < 5) || (def?.v4Only && major >= 5));
}

function compatibilityBadge(def) {
  const label = compatibilityLabel(def);
  return label ? `<span class="cfg-version-tag">${label}</span>` : "";
}

// Fallback for a boolean path with no entry above: "workers.doFooBar" ->
// "Foo bar". Keeps an unrecognized-but-real setting visible and readable
// rather than dropping it or showing the raw dotted path.
function fallbackLabel(path) {
  const last = path.split(".").pop();
  const spaced = last
    .replace(/^do/, "")
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .trim();
  if (!spaced) return last;
  return spaced.charAt(0).toUpperCase() + spaced.slice(1).toLowerCase();
}

// Non-boolean settings a human would actually want a real control for
// (text/number/select/tag-list), grouped the same way as TOGGLE_GROUPS.
// Unlike the toggles, this list is NOT auto-discovered from config.json -
// each field needs a specific input type (a duration string isn't the same
// UI as a webhook URL isn't the same UI as a keyword list), so it's
// hand-maintained same as the toggle descriptions. Descriptions are again
// verbatim from the README's "Configuration Options" tables.
const FIELD_GROUPS = [
  {
    title: "核心",
    fields: {
      sessionPath: {
        kind: "text",
        label: "会话存储路径",
        desc: "保存浏览器会话的目录",
        placeholder: "sessions",
      },
      rewardsMode: {
        kind: "select",
        label: "Rewards 模式",
        desc: "浏览器通过页面控件完成网页任务，并在处理其余弹出面板活动前检查 /earn。API 模式会登录、保存桌面端/移动端 Cookie 并关闭浏览器；其余工作（包括视觉搜索）改用 HTTP 完成。",
        options: [
          { value: "api", label: "API" },
          { value: "browser", label: "浏览器" },
        ],
        v5Only: true,
      },
      clusters: {
        kind: "number",
        label: "并发组数",
        desc: "并发处理的账号组数量",
        min: 0,
        step: 1,
        placeholder: "1",
      },
      globalTimeout: {
        kind: "text",
        label: "全局超时",
        desc: "所有操作的超时时间",
        placeholder: "30sec",
      },
      accountDelay: {
        kind: "delay",
        label: "下一个账号前的延迟",
        min: {
          path: "accountDelay.min",
          desc: "启动下一个已配置账号前的最短延迟",
          placeholder: "1min",
        },
        max: {
          path: "accountDelay.max",
          desc: "启动下一个已配置账号前的最长延迟",
          placeholder: "3min",
        },
      },
      taskDelay: {
        kind: "delay",
        label: "任务之间的延迟",
        v5Only: true,
        min: {
          path: "taskDelay.min",
          desc: "在同一平台上启动下一个任务前的最短延迟",
          placeholder: "15sec",
        },
        max: {
          path: "taskDelay.max",
          desc: "在同一平台上启动下一个任务前的最长延迟",
          placeholder: "30sec",
        },
      },
    },
  },
  {
    title: "搜索设置",
    fields: {
      "searchSettings.maxBonusSearches": {
        kind: "number",
        label: "最大额外搜索次数",
        desc: "每次运行的最大额外搜索次数（启用“额外搜索”时生效）",
        min: 0,
        step: 1,
        placeholder: "110",
      },
      "searchSettings.maxSearchOnBingAttempts": {
        kind: "number",
        label: "Explore on Bing 最大尝试次数",
        desc: "每个 Explore on Bing 活动最多尝试的未使用搜索词数量",
        min: 1,
        step: 1,
        placeholder: "3",
        v5Only: true,
      },
      "searchSettings.searchResultVisitTime": {
        kind: "text",
        label: "搜索结果停留时间",
        desc: "在每个搜索结果页停留的时间",
        placeholder: "10sec",
      },
      "searchSettings.searchDelay": {
        kind: "delay",
        label: "搜索间隔",
        min: {
          path: "searchSettings.searchDelay.min",
          desc: "两次搜索之间的最短延迟",
          placeholder: "30sec",
        },
        max: {
          path: "searchSettings.searchDelay.max",
          desc: "两次搜索之间的最长延迟",
          placeholder: "1min",
        },
      },
      "searchSettings.readDelay": {
        kind: "delay",
        label: "阅读延迟",
        min: {
          path: "searchSettings.readDelay.min",
          desc: "阅读任务的最短延迟",
          placeholder: "30sec",
        },
        max: {
          path: "searchSettings.readDelay.max",
          desc: "阅读任务的最长延迟",
          placeholder: "1min",
        },
      },
      "searchSettings.queryEngines": {
        kind: "tags",
        label: "查询来源",
        desc: "用于构建搜索词池的来源",
        placeholder: "例如 google, rss.bbc",
        hint: "可选：google、wikipedia、wikirandom、hackernews、reddit、local，或 rss.<来源>（如 rss.bbc、rss.googleNews）。",
      },
    },
  },
  {
    title: "日志",
    fields: {
      "consoleLogFilter.mode": {
        kind: "select",
        label: "控制台筛选模式",
        desc: "筛选模式（白名单/黑名单）",
        options: [
          { value: "whitelist", label: "白名单" },
          { value: "blacklist", label: "黑名单" },
        ],
      },
      "consoleLogFilter.levels": {
        kind: "tags",
        label: "控制台筛选级别",
        desc: "要筛选的日志级别",
        placeholder: "例如 error, warn",
        suggestions: ["error", "warn", "info", "debug"],
      },
      "consoleLogFilter.keywords": {
        kind: "tags",
        label: "控制台筛选关键词",
        desc: "要筛选的关键词",
        placeholder: "例如 starting account",
      },
      "consoleLogFilter.regexPatterns": {
        kind: "tags",
        label: "控制台筛选正则",
        desc: "用于筛选的正则表达式",
        placeholder: "例如 ^Error:",
        mono: true,
      },
    },
  },
  {
    title: "Webhook 通知",
    fields: {
      "webhook.discord.url": {
        kind: "text",
        label: "Discord Webhook 地址",
        desc: "Discord Webhook 地址",
        placeholder: "https://discord.com/api/webhooks/...",
      },
      "webhook.telegram.botToken": {
        kind: "text",
        label: "Telegram Bot Token",
        desc: "Telegram Bot Token",
      },
      "webhook.telegram.chatId": {
        kind: "text",
        label: "Telegram 会话 ID",
        desc: "Telegram 会话 ID",
      },
      "webhook.ntfy.url": {
        kind: "text",
        label: "ntfy 服务器地址",
        desc: "ntfy 服务器地址",
      },
      "webhook.ntfy.topic": {
        kind: "text",
        label: "ntfy 主题",
        desc: "ntfy 主题",
      },
      "webhook.ntfy.token": {
        kind: "text",
        label: "ntfy 认证令牌",
        desc: "ntfy 认证令牌",
      },
      "webhook.ntfy.title": {
        kind: "text",
        label: "ntfy 通知标题",
        desc: "通知标题",
        placeholder: "Microsoft-Rewards-Script",
      },
      "webhook.ntfy.tags": {
        kind: "tags",
        label: "ntfy 标签",
        desc: "通知标签",
        placeholder: "例如 bot, notify",
      },
      "webhook.ntfy.priority": {
        kind: "select",
        label: "ntfy 优先级",
        desc: "通知优先级（1-5）",
        numeric: true,
        options: [
          { value: "1", label: "1 – 最低" },
          { value: "2", label: "2 – 较低" },
          { value: "3", label: "3 – 默认" },
          { value: "4", label: "4 – 较高" },
          { value: "5", label: "5 – 最高" },
        ],
      },
      "webhook.webhookLogFilter.mode": {
        kind: "select",
        label: "Webhook 筛选模式",
        desc: "筛选模式（白名单/黑名单）",
        options: [
          { value: "whitelist", label: "白名单" },
          { value: "blacklist", label: "黑名单" },
        ],
      },
      "webhook.webhookLogFilter.levels": {
        kind: "tags",
        label: "Webhook 筛选级别",
        desc: "要发送的日志级别",
        placeholder: "例如 error, warn",
        suggestions: ["error", "warn", "info", "debug"],
      },
      "webhook.webhookLogFilter.keywords": {
        kind: "tags",
        label: "Webhook 筛选关键词",
        desc: "要筛选的关键词",
        placeholder: "例如 starting account",
      },
      "webhook.webhookLogFilter.regexPatterns": {
        kind: "tags",
        label: "Webhook 筛选正则",
        desc: "用于筛选的正则表达式",
        placeholder: "例如 ^Error:",
        mono: true,
      },
    },
  },
];

// Looked up by group title when rendering the combined toggles+fields
// section, so each group's card can render its fields (if any) right under
// its toggles (if any) - see renderSettings().
const FIELD_GROUPS_BY_TITLE = new Map(
  FIELD_GROUPS.map((g) => [g.title, g.fields]),
);

// The exact filter the bot's own maintainer uses for push-notification
// webhooks (ntfy, and equally relevant to Discord/Telegram): without it,
// every log line - including debug noise - goes out as a notification.
const RECOMMENDED_WEBHOOK_FILTER = {
  webhook: {
    webhookLogFilter: {
      enabled: true,
      mode: "whitelist",
      levels: [],
      keywords: ["starting account", "select number", "collected"],
      regexPatterns: [],
    },
  },
};

function deepDiff(base, next) {
  const out = {};
  for (const [k, v] of Object.entries(next)) {
    const b = isPlainObject(base) ? base[k] : undefined;
    if (isPlainObject(v) && isPlainObject(b)) {
      const sub = deepDiff(b, v);
      if (Object.keys(sub).length) out[k] = sub;
    } else if (JSON.stringify(v) !== JSON.stringify(b)) {
      out[k] = v;
    }
  }
  return out;
}

function booleanPaths(obj, prefix = "") {
  let out = [];
  for (const [k, v] of Object.entries(obj)) {
    const path = prefix ? `${prefix}.${k}` : k;
    if (typeof v === "boolean") out.push({ path, value: v });
    else if (isPlainObject(v)) out = out.concat(booleanPaths(v, path));
  }
  return out;
}

function nest(path, value) {
  const parts = path.split(".");
  const root = {};
  let node = root;
  for (let i = 0; i < parts.length - 1; i++) {
    node[parts[i]] = {};
    node = node[parts[i]];
  }
  node[parts[parts.length - 1]] = value;
  return root;
}

function setDeep(obj, path, value) {
  const parts = path.split(".");
  let node = obj;
  for (let i = 0; i < parts.length - 1; i++) node = node[parts[i]];
  node[parts[parts.length - 1]] = value;
}

function getDeep(obj, path) {
  let node = obj;
  for (const key of path.split(".")) {
    if (node == null) return undefined;
    node = node[key];
  }
  return node;
}

// Same shape as configEditor.js's server-side deepMerge (objects merge key
// by key, arrays/scalars replace wholesale) - used to fold a just-saved
// patch into the in-memory `loaded` config without a full re-fetch. No
// __proto__ guard here since these patches are always ones we built
// ourselves from known field paths, never parsed from outside input.
function localMerge(base, patch) {
  if (!isPlainObject(patch)) return patch;
  const out = { ...(isPlainObject(base) ? base : {}) };
  for (const [k, v] of Object.entries(patch)) {
    out[k] = isPlainObject(v) ? localMerge(out[k], v) : v;
  }
  return out;
}

// Folds a successful save's patch into `loaded` and refreshes the combined
// toggles+fields section plus the raw JSON editor. Used by every control in
// that section (toggle switches, text/select/tag fields, the recommended-
// filter tip) - a single rebuild keeps all of it consistent, e.g. flipping
// "Webhook log filter" on via the tip button correctly checks that same
// toggle switch too, since they're now rendered from the same pass.
function afterSave(patch) {
  loaded = localMerge(loaded, patch);
  renderSettings();
  editorBaseline = U.$("#cfgEditor", rootEl).value = JSON.stringify(loaded, null, 2);
}

function hasRawEdits() {
  return Boolean(loaded && U.$("#cfgEditor", rootEl)?.value !== editorBaseline);
}

function showNotice(id, message, kind = "warn") {
  const el = U.$(`#${id}`, rootEl);
  el.hidden = !message;
  el.className = `notice notice--${kind}`;
  el.innerHTML = message || "";
}

// Combines a field's description with its raw config path into one native
// tooltip string (description on the first line, path on the second) so
// hovering still surfaces both pieces of info now that neither is shown
// as visible on-page text.
function fieldTooltip(path, desc) {
  return desc ? `${desc}\n${path}` : path;
}

function settingHelpHtml(path, label, desc, meta = null, className = "") {
  const helpId = `cfg-help-${path.replace(/[^a-zA-Z0-9]/g, "-")}`;
  const labelHtml = `${U.escapeHtml(label)}${compatibilityBadge(meta)}`;
  if (!desc) return `<span class="cfg-help-label">${labelHtml}</span>`;
  return `
        <button type="button" class="cfg-help-toggle ${className}" data-toggle-help aria-expanded="false" aria-controls="${helpId}" title="显示设置说明">
            <span class="cfg-help-label">${labelHtml}</span>
            <i class="ph ph-info" aria-hidden="true"></i>
        </button>
        <p class="cfg-help-description" id="${helpId}" hidden>${U.escapeHtml(desc)}</p>`;
}

function switchHtml(b) {
  const meta = TOGGLE_META[b.path];
  const label = meta?.label || fallbackLabel(b.path);
  const desc = meta?.desc || "";
  const disabled = isVersionDisabled(meta);
  return `
        <div class="switch${disabled ? " switch-disabled" : ""}">
            <input type="checkbox" data-path="${U.escapeAttr(b.path)}" aria-label="${U.escapeAttr(label)}" ${b.value ? "checked" : ""} ${disabled ? "disabled" : ""}>
            ${settingHelpHtml(b.path, label, desc, meta, "switch-help")}
        </div>`;
}

function renderSettings() {
  const host = U.$("#cfgSettings", rootEl);
  if (!host) return;

  // Group booleans in TOGGLE_GROUP_ORDER order; anything unrecognized falls
  // into a trailing "Other settings" group rather than being dropped.
  const bools = booleanPaths(loaded);
  const discovered = new Set(bools.map((item) => item.path));
  for (const [path, def] of Object.entries(TOGGLE_META)) {
    if (def.v5Only && !discovered.has(path)) {
      bools.push({ path, value: false });
    }
  }
  const togglesByGroup = new Map();
  for (const b of bools) {
    const groupTitle = TOGGLE_META[b.path]?.group || OTHER_GROUP_TITLE;
    if (!togglesByGroup.has(groupTitle)) togglesByGroup.set(groupTitle, []);
    togglesByGroup.get(groupTitle).push(b);
  }

  // TOGGLE_GROUP_ORDER already lists every group that can have detail
  // fields too (Core/Search settings/Logging/Webhooks are a subset of it),
  // so it's the single source of truth for section order - toggles for a
  // group render first, its detail fields render underneath, in the same
  // card, so e.g. "Webhook log filter" (the enable toggle) sits directly
  // above the filter's mode/levels/keywords fields it controls.
  host.innerHTML = TOGGLE_GROUP_ORDER.filter(
    (title) => togglesByGroup.has(title) || FIELD_GROUPS_BY_TITLE.has(title),
  )
    .map((title) => {
      const toggles = togglesByGroup.get(title) || [];
      const fields = FIELD_GROUPS_BY_TITLE.get(title);
      return `
        <div class="acc-detail-group">
            <h3 class="acc-detail-group-title">${U.escapeHtml(title)}</h3>
            ${toggles.length ? `<div class="switch-grid">${toggles.map(switchHtml).join("")}</div>` : ""}
            ${title === "Webhook 通知" ? webhookFilterTipHtml() + pointsGoalHtml() : ""}
            ${fields
          ? `<div class="field-grid">${Object.entries(fields)
            .map(([path, def]) => fieldHtml(path, def))
            .join("")}</div>`
          : ""
        }
        </div>`;
    })
    .join("");

  bindToggleEvents(host);
  bindFieldEvents(host);
}

function bindToggleEvents(host) {
  host.querySelectorAll("button[data-toggle-help]").forEach((button) =>
    button.addEventListener("click", () => {
      const expanded = button.getAttribute("aria-expanded") === "true";
      button.setAttribute("aria-expanded", String(!expanded));
      button.nextElementSibling.hidden = expanded;
      button.title = expanded ? "显示设置说明" : "隐藏设置说明";
    }),
  );

  host.querySelectorAll('input[type="checkbox"][data-path]').forEach((input) =>
    input.addEventListener("change", async () => {
      const path = input.dataset.path;
      const value = input.checked;
      input.disabled = true;
      try {
        await save(nest(path, value), `${path} \u2192 ${value}`);
        afterSave(nest(path, value)); // rebuilds the whole section from the new state
      } catch {
        input.checked = !value; // roll the switch back; save() already explained why
        input.disabled = false;
      }
    }),
  );
}

function listId(path) {
  return `dl-${path.replace(/[^a-zA-Z0-9]/g, "-")}`;
}

function textFieldHtml(path, def) {
  const type = def.kind === "number" ? "number" : "text";
  const raw = getDeep(loaded, path);
  const locked = typeof raw === "string" && raw === REDACTED;
  const disabled = locked || isVersionDisabled(def);
  const value = locked ? "" : (raw ?? "");
  const inputId = `cfg-input-${path.replace(/[^a-zA-Z0-9]/g, "-")}`;
  const placeholder = locked
    ? "已隐藏 — 请开启上方的“显示敏感值”后编辑"
    : def.placeholder || "";
  return `
        <div class="field field-item">
            ${settingHelpHtml(path, def.label, def.desc, def)}
            <input id="${inputId}" class="input" type="${type}" data-path="${U.escapeAttr(path)}" aria-label="${U.escapeAttr(def.label)}"
                value="${U.escapeAttr(String(value))}"
                placeholder="${U.escapeAttr(placeholder)}"
                ${disabled ? "disabled" : ""}
                ${def.min != null ? `min="${def.min}"` : ""}
                ${def.step != null ? `step="${def.step}"` : ""}>
            ${locked ? '<span class="field-locked">\uD83D\uDD12 显示敏感值后可见</span>' : ""}
        </div>`;
}

function selectFieldHtml(path, def) {
  const raw = getDeep(loaded, path);
  const current = raw == null ? "" : String(raw);
  const disabled = isVersionDisabled(def);
  const inputId = `cfg-input-${path.replace(/[^a-zA-Z0-9]/g, "-")}`;
  return `
        <div class="field field-item">
            ${settingHelpHtml(path, def.label, def.desc, def)}
            <select id="${inputId}" class="input" data-path="${U.escapeAttr(path)}" aria-label="${U.escapeAttr(def.label)}" ${disabled ? "disabled" : ""} ${def.numeric ? 'data-numeric="1"' : ""}>
                ${def.options
      .map(
        (o) =>
          `<option value="${U.escapeAttr(o.value)}" ${String(o.value) === current ? "selected" : ""}>${U.escapeHtml(o.label)}</option>`,
      )
      .join("")}
            </select>
          </div>`;
}

function tagsFieldHtml(path, def) {
  const raw = getDeep(loaded, path);
  const items = Array.isArray(raw) ? raw : [];
  const dlId = def.suggestions ? listId(path) : null;
  return `
        <div class="field field-item field-tags" data-tags-path="${U.escapeAttr(path)}">
            ${settingHelpHtml(path, def.label, def.desc, def)}
            <div class="tag-chips">
                ${items
      .map(
        (item, i) => `
                    <span class="tag-chip${def.mono ? " tag-chip--mono" : ""}">
                        <span class="tag-chip-text">${U.escapeHtml(String(item))}</span>
                        <button type="button" class="tag-chip-remove" data-tag-remove="${i}" aria-label="移除 ${U.escapeAttr(String(item))}">&times;</button>
                    </span>`,
      )
      .join("")}
                ${!items.length ? '<span class="empty-note tag-empty">未设置</span>' : ""}
            </div>
            <div class="tag-add">
                <input class="input tag-add-input" type="text" aria-label="Add ${U.escapeAttr(def.label)}" placeholder="${U.escapeAttr(def.placeholder || "添加值…")}" ${dlId ? `list="${dlId}"` : ""}>
                <button type="button" class="btn btn-small tag-add-btn">添加</button>
            </div>
            ${dlId ? `<datalist id="${dlId}">${def.suggestions.map((s) => `<option value="${U.escapeAttr(s)}">`).join("")}</datalist>` : ""}
            ${def.hint ? `<span class="field-hint">${U.escapeHtml(def.hint)}</span>` : ""}
        </div>`;
}

function delaySubFieldHtml(groupLabel, subLabel, sub, def = null) {
  const value = getDeep(loaded, sub.path);
  const inputId = `cfg-input-${sub.path.replace(/[^a-zA-Z0-9]/g, "-")}`;
  const label = `${groupLabel} \u2014 ${subLabel}`;
  const disabled = isVersionDisabled(def);
  return `
        <div class="field field-item">
            ${settingHelpHtml(sub.path, label, sub.desc, def)}
            <input id="${inputId}" class="input" type="text" data-path="${U.escapeAttr(sub.path)}" aria-label="${U.escapeAttr(label)}" ${disabled ? "disabled" : ""}
                value="${U.escapeAttr(value ?? "")}" placeholder="${U.escapeAttr(sub.placeholder || "")}">
        </div>`;
}

function fieldHtml(path, def) {
  switch (def.kind) {
    case "text":
    case "number":
      return textFieldHtml(path, def);
    case "select":
      return selectFieldHtml(path, def);
    case "tags":
      return tagsFieldHtml(path, def);
    case "delay":
      return (
        delaySubFieldHtml(def.label, "最小", def.min, def) +
        delaySubFieldHtml(def.label, "最大", def.max, def)
      );
    default:
      return "";
  }
}

function webhookFilterTipHtml() {
  return `
        <p class="notice notice--info cfg-tip">
            在启用 ntfy 这类推送通知 Webhook 前，请先将 <strong>Webhook 日志筛选</strong>设为<em>开启</em>，
            否则每一条日志（包括调试噪音）都会发送通知。
            启用后只会推送账号开始、两步验证码和账号完成摘要。
            使用白名单模式，并通过下方“Webhook 筛选关键词”字段精确自定义
            你希望接收哪些通知。
            <span class="notice-actions">
                <button type="button" id="cfgWebhookFilterTipBtn" class="btn btn-primary btn-small">应用推荐筛选</button>
                <span class="notice-sub">白名单 · starting account、select number、collected</span>
            </span>
        </p>`;
}

const GOAL_FILTER_PATH = "webhook.webhookLogFilter";

function pointsGoalHtml() {
  const filter = getDeep(loaded, GOAL_FILTER_PATH) || {};
  const current = findGoal(filter.regexPatterns);
  const blacklist = filter.mode === "blacklist";
  let status = "";
  if (blacklist) {
    status =
      "Webhook 筛选当前处于<strong>黑名单</strong>模式，匹配的日志会被屏蔽而不是发送。请切换为白名单模式以使用积分目标。";
  } else if (current && filter.enabled === false) {
    status =
      "已保存积分目标，但 <strong>Webhook 日志筛选</strong>处于关闭状态，因此所有日志仍会被发送。请开启它以仅接收目标提醒。";
  } else if (current) {
    status = `当账号运行结束且积分达到 <strong>${current.goal.toLocaleString()}</strong> 或以上时发出提醒。`;
  }
  return `
        <div class="notice notice--info cfg-tip">
            <strong>积分目标提醒：</strong>
            当账号余额达到此积分<em>或更高</em>时发送通知，
            例如足够兑换某个奖励。它会匹配任何大于等于目标的余额（不只是恰好等于），
            在每个账号运行结束时检查。在你兑换并调高或清除目标之前，
            每次运行都会继续提醒。
            <span class="notice-actions">
                <input id="cfgGoalInput" class="input cfg-goal-input" type="number" inputmode="numeric" min="1" step="1"
                    aria-label="积分目标" placeholder="例如 6500" value="${current ? current.goal : ""}" ${blacklist ? "disabled" : ""}>
                <button type="button" id="cfgGoalSave" class="btn btn-primary btn-small" ${blacklist ? "disabled" : ""}>${current ? "更新目标" : "设置目标"}</button>
                ${current ? '<button type="button" id="cfgGoalClear" class="btn btn-small">清除</button>' : ""}
                ${status ? `<span class="notice-sub">${status}</span>` : ""}
            </span>
        </div>`;
}

async function commitGoal(goal) {
  const filter = getDeep(loaded, GOAL_FILTER_PATH) || {};
  const patterns = withGoal(filter.regexPatterns, goal);
  const patch = nest(`${GOAL_FILTER_PATH}.regexPatterns`, patterns);
  await save(
    patch,
    goal == null ? "已清除积分目标" : `积分目标 → ${goal.toLocaleString()}`,
  );
  afterSave(patch);
}

function bindFieldEvents(host) {
  host.querySelectorAll("input.input[data-path]").forEach((input) => {
    if (input.disabled) return; // locked/redacted - nothing to bind
    const path = input.dataset.path;
    const isNumber = input.type === "number";
    const original = input.value;

    const commit = async () => {
      const next = input.value.trim();
      if (next === original.trim()) return;
      if (next === "") {
        input.value = original;
        return;
      }
      const value = isNumber ? Number(next) : next;
      if (isNumber && Number.isNaN(value)) {
        U.toast("请输入有效的数字。", "error");
        input.value = original;
        return;
      }
      input.disabled = true;
      try {
        await save(nest(path, value), `${path} \u2192 ${value}`);
        afterSave(nest(path, value));
      } catch {
        input.value = original; // save() already explained why
      } finally {
        input.disabled = false;
      }
    };

    input.addEventListener("blur", commit);
    input.addEventListener("keydown", (e) => {
      if (e.key === "Enter") input.blur();
    });
  });

  host.querySelectorAll("select.input[data-path]").forEach((select) => {
    const path = select.dataset.path;
    const numeric = select.dataset.numeric === "1";
    select.addEventListener("change", async () => {
      const raw = select.value;
      const value = numeric ? Number(raw) : raw;
      select.disabled = true;
      try {
        await save(nest(path, value), `${path} \u2192 ${value}`);
        afterSave(nest(path, value));
      } catch {
        const prev = getDeep(loaded, path);
        select.value = prev == null ? "" : String(prev); // save() already explained why
      } finally {
        select.disabled = false;
      }
    });
  });

  host.querySelectorAll("[data-tags-path]").forEach((wrap) => {
    const path = wrap.dataset.tagsPath;
    const controls = () => wrap.querySelectorAll("input,button");

    const commitTags = async (nextItems) => {
      controls().forEach((el) => (el.disabled = true));
      try {
        await save(
          nest(path, nextItems),
          `${path} → ${nextItems.length} 项`,
        );
        afterSave(nest(path, nextItems)); // re-renders this field with the new list
      } catch {
        controls().forEach((el) => (el.disabled = false)); // save() already explained why
      }
    };

    wrap.querySelectorAll("[data-tag-remove]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const idx = Number(btn.dataset.tagRemove);
        const items = Array.isArray(getDeep(loaded, path))
          ? [...getDeep(loaded, path)]
          : [];
        items.splice(idx, 1);
        commitTags(items);
      });
    });

    const input = wrap.querySelector(".tag-add-input");
    const addBtn = wrap.querySelector(".tag-add-btn");
    const addFromInput = () => {
      const value = input.value.trim();
      if (!value) return;
      const items = Array.isArray(getDeep(loaded, path))
        ? [...getDeep(loaded, path)]
        : [];
      if (items.includes(value)) {
        U.toast("该值已在列表中。", "info");
        input.value = "";
        return;
      }
      items.push(value);
      commitTags(items);
    };
    addBtn?.addEventListener("click", addFromInput);
    input?.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        addFromInput();
      }
    });
  });

  const goalInput = U.$("#cfgGoalInput", host);
  const goalSave = U.$("#cfgGoalSave", host);
  const goalClear = U.$("#cfgGoalClear", host);
  const runGoal = async (goal) => {
    [goalInput, goalSave, goalClear].forEach((el) => el && (el.disabled = true));
    try {
      await commitGoal(goal);
    } catch {
      // save() already explained why
      [goalInput, goalSave, goalClear].forEach((el) => el && (el.disabled = false));
    }
  };
  const savedGoal = () =>
    findGoal(getDeep(loaded, GOAL_FILTER_PATH)?.regexPatterns)?.goal ?? null;
  goalSave?.addEventListener("click", () => {
    const action = goalAction(goalInput.value, savedGoal());
    if (action.type === "invalid") {
      U.toast("请输入整数积分，例如 6500。", "error");
      return;
    }
    runGoal(action.type === "clear" ? null : action.goal);
  });
  // Emptying the field with a goal saved turns the button into "Clear goal".
  goalInput?.addEventListener("input", () => {
    if (goalSave) goalSave.textContent = goalButtonLabel(goalInput.value, savedGoal());
  });
  goalInput?.addEventListener("keydown", (e) => {
    if (e.key === "Enter") goalSave?.click();
  });
  goalClear?.addEventListener("click", () => runGoal(null));

  const tipBtn = U.$("#cfgWebhookFilterTipBtn", host);
  tipBtn?.addEventListener("click", async () => {
    tipBtn.disabled = true;
    tipBtn.textContent = "应用中\u2026";
    try {
      await save(RECOMMENDED_WEBHOOK_FILTER, "recommended webhook filter");
      afterSave(RECOMMENDED_WEBHOOK_FILTER);
    } catch {
      // save() already explained why
    } finally {
      tipBtn.disabled = false;
      tipBtn.textContent = "应用推荐筛选";
    }
  });
}

function explainConfigError(e) {
  if (e.status === 403) {
    return {
      kind: "warn",
      message:
        "控制 API 已禁用配置写入。请在机器人环境变量中设置 <code>API_ALLOW_CONFIG_WRITE=true</code> 并重启。",
    };
  }
  if (e.status === 422) {
    const errors = (e.body && e.body.errors) || [];
    return {
      kind: "error",
      message: `<strong>机器人拒绝了此配置：</strong><ul>${errors.map((x) => `<li>${U.escapeHtml(x)}</li>`).join("")}</ul>`,
    };
  }
  return { kind: "error", message: U.escapeHtml(e.message) };
}

async function save(patch, description) {
  configLoadSequence++;
  pendingWrites++;
  try {
    const res = await configApi().patchConfig(patch);
    showNotice("cfgNotice", "");
    U.toast(`已保存：${description}。下次运行时生效。`, "success");
    return res;
  } catch (e) {
    const { kind, message } = explainConfigError(e);
    showNotice("cfgNotice", message, kind);
    U.toast(e.message, "error");
    throw e;
  } finally {
    pendingWrites--;
  }
}

async function checkDrift() {
  try {
    drift = await configApi().configDiff();
  } catch {
    drift = null; // best-effort; the rest of the page works fine without it
  }
  renderDrift();
}

function renderDrift() {
  const el = U.$("#cfgDrift", rootEl);
  if (!el) return;
  if (!drift || drift.upToDate || !drift.addedKeys?.length) {
    el.hidden = true;
    el.innerHTML = "";
    return;
  }
  const n = drift.addedKeys.length;
  el.hidden = false;
  el.className = "notice notice--warn";
  el.innerHTML = `
    <strong>配置有更新</strong> — 最近的脚本更新新增了 ${n} 个字段：
    <ul>${drift.addedKeys.map((k) => `<li><code>${U.escapeHtml(k)}</code></li>`).join("")}</ul>
    <div class="notice-actions">
      <button type="button" id="cfgSyncBtn" class="btn btn-primary btn-small">立即同步</button>
      <span class="notice-sub">以默认值补充缺失字段。你现有的值不会被修改。</span>
    </div>`;
  U.$("#cfgSyncBtn", rootEl).addEventListener("click", doSync);
}

async function doSync() {
  const btn = U.$("#cfgSyncBtn", rootEl);
  btn.disabled = true;
  btn.textContent = "同步中\u2026";
  configLoadSequence++;
  pendingWrites++;
  try {
    const result = await configApi().syncConfig();
    showNotice("cfgNotice", "");
    U.toast(
      result.patched
        ? `已同步 ${result.addedKeys.length} 个字段。下次运行时生效。`
        : "已是最新。",
      "success",
    );
    await loadConfig(U.$("#cfgReveal", rootEl)?.checked || false); // reload config.json (now includes the synced fields) and re-check drift
  } catch (e) {
    const { kind, message } = explainConfigError(e);
    showNotice("cfgNotice", message, kind);
    btn.disabled = false;
    btn.textContent = "立即同步";
  } finally {
    pendingWrites--;
  }
}

// Shared by initial load, "Reload from API", the reveal-secrets toggle, and
// post-sync reload - one place that fetches config.json + drift status together.
async function loadConfig(reveal, { preserveEdits = false } = {}) {
  const sequence = ++configLoadSequence;
  const res = await configApi().config(reveal);
  if (sequence !== configLoadSequence || (preserveEdits && (hasRawEdits() || pendingWrites))) return null;
  loaded = res.config;
  paint();
  checkDrift(); // not awaited - drift banner fills in once it resolves, doesn't block the rest of the page
  return res;
}

function paint() {
  editorBaseline = U.$("#cfgEditor", rootEl).value = JSON.stringify(loaded, null, 2);
  U.$("#cfgEditor", rootEl).disabled = false;
  U.$("#cfgSave", rootEl).disabled = false;
  U.$("#cfgReveal", rootEl).disabled = false;
  renderSettings();
  showNotice("cfgNotice", "");
}

export default {
  id: "config",
  label: "配置",
  interval: 0, // never poll: it would stomp on whatever is in the editor

  mount(root, ctx) {
    rootEl = root;
    context = ctx;
    scriptVersion = ctx?.status?.version || null;
    root.innerHTML = `
            <p class="notice notice--warn" id="cfgNotice" hidden></p>
            <div id="cfgDrift" hidden></div>

        <section class="panel toggle-banner" aria-labelledby="cfg-reveal-heading">
          <div class="toggle-banner-copy">
            <h2 class="toggle-banner-title" id="cfg-reveal-heading">显示敏感值</h2>
                    <p class="toggle-banner-help">允许查看敏感密钥。需要在控制 API 上设置 <code>API_ALLOW_CONFIG_REVEAL=true</code>。</p>
          </div>
          <label class="toggle-banner-toggle" title="从控制 API 获取 Webhook 地址和令牌">
            <input type="checkbox" id="cfgReveal" role="switch" aria-label="显示敏感值" disabled>
            <span class="toggle-banner-track" aria-hidden="true"></span>
            <span class="visually-hidden">显示敏感值</span>
          </label>
        </section>

            <section class="panel" aria-labelledby="cfg-settings-heading">
                <div class="panel-head">
                    <h2 id="cfg-settings-heading">设置</h2>
                    <span class="panel-sub">每次更改都会自动保存，下次运行时生效。</span>
                </div>
                <div class="cfg-toggle-groups" id="cfgSettings"></div>
            </section>

            <section class="panel" aria-labelledby="cfg-raw-heading">
                <div class="panel-head">
                    <h2 id="cfg-raw-heading">原始配置</h2>
                    <span class="panel-sub">只发送你实际修改过的字段</span>
                </div>

                <textarea id="cfgEditor" class="editor" spellcheck="false" autocomplete="off" aria-label="config.json" disabled></textarea>

                <div class="form-actions">
                    <button type="button" id="cfgSave" class="btn btn-primary" disabled>保存更改</button>
                    <button type="button" id="cfgReload" class="btn" title="放弃未保存的编辑，并从机器人重新获取 config.json。">从 API 重新加载</button>
                </div>
            </section>`;
    const single = document.createElement("div");
    single.id = "configSingleServer";
    single.dataset.targetContent = "";
    while (root.firstChild) single.appendChild(root.firstChild);
    const all = document.createElement("div");
    all.id = "configAllServers";
    all.dataset.targetContent = "";
    all.hidden = true;
    root.append(all, single);

    U.$("#cfgReload", root).addEventListener("click", () => this.refresh(ctx, { force: true }));

    U.$("#cfgReveal", root).addEventListener("change", async (e) => {
      try {
        const res = await loadConfig(e.target.checked);
        if (e.target.checked && res?.redacted) {
          showNotice(
            "cfgNotice",
            "控制 API 拒绝显示密钥。请在控制 API 上设置 <code>API_ALLOW_CONFIG_REVEAL=true</code>（以及 <code>API_TOKEN</code>）以启用。",
          );
        }
      } catch (err) {
        U.toast(err.message, "error");
      }
    });

    U.$("#cfgSave", root).addEventListener("click", async () => {
      let edited;
      try {
        edited = JSON.parse(U.$("#cfgEditor", root).value);
      } catch (err) {
        showNotice(
          "cfgNotice",
          `JSON 无效：${U.escapeHtml(err.message)}`,
          "error",
        );
        return;
      }

      const patch = deepDiff(loaded, edited);
      if (!Object.keys(patch).length) {
        U.toast("没有任何更改。", "info");
        return;
      }

      if (JSON.stringify(patch).includes(REDACTED)) {
        showNotice(
          "cfgNotice",
          "此更改会用 <code>" +
          REDACTED +
          "</code> 覆盖真实密钥。请先在控制 API 上启用 <code>API_ALLOW_CONFIG_REVEAL=true</code> 并勾选“显示敏感值”。",
          "error",
        );
        return;
      }

      try {
        await save(
          patch,
          `${Object.keys(patch).length} 个字段`,
        );
        loaded = edited;
        editorBaseline = U.$("#cfgEditor", root).value;
        renderSettings();
      } catch {
      }
    });
  },

  async refresh(ctx, { force = false } = {}) {
    context = ctx;
    const selectedId = ctx.selectedServer?.() || "";
    const allHost = U.$("#configAllServers", rootEl);
    const singleHost = U.$("#configSingleServer", rootEl);
    allHost.hidden = Boolean(selectedId);
    singleHost.hidden = !selectedId;
    if (!selectedId) {
      let connections;
      try {
        connections = (await ctx.api.connections()).connections || [];
      } catch (error) {
        allHost.innerHTML = `<p class="notice notice--warn">${U.escapeHtml(error.message)}</p>`;
        return;
      }
      const servers = connections.filter((server) => server.enabled);
      const sequence = ++configLoadSequence;
      allConfigGroups = await Promise.all(servers.map(async (server) => {
        const client = ctx.api.forServer(server.id);
        const results = await Promise.allSettled([client.config(), client.configDiff()]);
        const configResult = results[0];
        const driftResult = results[1];
        if (configResult.status === "rejected") {
          return { server, error: configResult.reason.message };
        }
        return {
          server,
          config: configResult.value.config,
          drift: driftResult.status === "fulfilled" ? driftResult.value : null,
          driftError: driftResult.status === "rejected" ? `版本检查失败：${driftResult.reason.message}` : null,
        };
      }));
      if (sequence === configLoadSequence) renderAllConfigs();
      return;
    }
    if (!force && (hasRawEdits() || pendingWrites)) return;
    scriptVersion = ctx?.status?.version || scriptVersion;
    try {
      const reveal = U.$("#cfgReveal", rootEl)?.checked || false;
      await loadConfig(reveal, { preserveEdits: !force });
    } catch (e) {
      showNotice("cfgNotice", U.escapeHtml(e.message), "error");
    }
  },

  canChangeServer() {
    if (pendingWrites) {
      U.toast("请等待配置更改保存完成。", "warn");
      return false;
    }
    return !hasRawEdits() || window.confirm("放弃未保存的配置更改并切换服务器？");
  },

  onState(status, ctx) {
    if (status?.serverId && status.serverId !== ctx?.status?.serverId) return;
    const nextVersion = status?.version || null;
    if (nextVersion === scriptVersion) return;
    scriptVersion = nextVersion;
    if (loaded) renderSettings();
  },
};
