import * as U from "../util.js";

const PRESETS = [
  ["每天 09:00", "0 9 * * *"],
  ["每天两次（09:00、21:00）", "0 9,21 * * *"],
  ["每 6 小时", "0 */6 * * *"],
  ["每 12 小时", "0 */12 * * *"],
  ["工作日 08:00", "0 8 * * 1-5"],
];

const TARGET_LABEL = {
  local: "本仪表板",
  remote: "机器人容器（Docker cron）",
};

function lastResultLabel(value) {
  if (!value) return "–";
  const map = {
    "started": "已启动",
    "started after dashboard restart": "仪表板重启后补跑",
    "skipped (a run was already in progress)": "已跳过（已有运行进行中）",
    "skipped (the API already had a run active)": "已跳过（API 已有运行进行中）",
  };
  if (map[value]) return map[value];
  const failed = String(value).match(/^failed: (.*)$/);
  if (failed) return `失败：${failed[1]}`;
  const missed = String(value).match(/^missed run skipped \(outside (\d+)-minute grace period\)$/);
  if (missed) return `已跳过错过的运行（超出 ${missed[1]} 分钟宽限期）`;
  if (value === "missed run skipped after dashboard restart") return "仪表板重启后跳过了错过的运行";
  return value;
}

let rootEl = null;
let data = { local: null, remote: null, remoteSupported: false };
let target = "local";
let initialTargetChosen = false;
let current = null;
let dirty = false;
let accountOptions = [];
let context = null;
let descriptionSequence = 0;
let cronValid = false;
let saving = false;
let refreshSequence = 0;
let allScheduleGroups = [];

function renderAllSchedules() {
  const host = U.$("#scheduleAllServers", rootEl);
  if (!host) return;
  if (!allScheduleGroups.length) {
    host.innerHTML = '<p class="empty-note">尚未配置已启用的服务器。</p>';
    return;
  }
  const sections = allScheduleGroups.map(({ server, schedule, error }) => {
    const schedulerRows = ["local", "remote"]
      .filter((name) => name === "local" || schedule?.remoteSupported)
      .map((name) => {
        const item = schedule?.[name];
        return `<div class="acc-detail-group">
          <h3 class="acc-detail-group-title">${U.escapeHtml(TARGET_LABEL[name])}</h3>
          ${item ? `<dl class="kv">
            <div><dt>状态</dt><dd>${item.enabled ? "已启用" : "已停用"}</dd></div>
            <div><dt>Cron 表达式</dt><dd><code>${U.escapeHtml(item.cron || "\u2013")}</code></dd></div>
            <div><dt>说明</dt><dd>${U.escapeHtml(item.description || "\u2013")}</dd></div>
            <div><dt>下次运行</dt><dd>${item.nextRunAt ? U.escapeHtml(U.fmtDateTime(item.nextRunAt)) : "\u2013"}</dd></div>
            <div><dt>上次触发</dt><dd>${item.lastTriggeredAt ? U.escapeHtml(U.fmtDateTime(item.lastTriggeredAt)) : "\u2013"}</dd></div>
            <div><dt>上次结果</dt><dd>${U.escapeHtml(lastResultLabel(item.lastResult))}</dd></div>
            <div><dt>排除账号</dt><dd>${(item.excludedAccountIndexes || []).length
              ? U.escapeHtml(item.excludedAccountIndexes.join(", "))
              : "无"}</dd></div>
            <div><dt>已在运行时跳过</dt><dd>${item.skipIfRunning ? "是" : "否"}</dd></div>
            <div><dt>随机延迟</dt><dd>${item.randomOffsetMinutes ? `0-${item.randomOffsetMinutes} 分钟` : "无"}</dd></div>
            <div><dt>时区</dt><dd>${U.escapeHtml(item.timezone || "\u2013")}</dd></div>
          </dl>` : '<p class="empty-note">无法获取定时计划信息。</p>'}
        </div>`;
      }).join("");
    return `<section class="panel">
      <div class="panel-head">
        <h2>${U.escapeHtml(server.name)}</h2>
        <button type="button" class="btn btn-small" data-manage-schedule="${U.escapeAttr(server.id)}">管理定时计划</button>
      </div>
      ${error ? `<p class="notice notice--warn">${U.escapeHtml(error)}</p>` : schedulerRows}
    </section>`;
  }).join("");
  host.innerHTML = `<p class="hint">“全部服务器”仅以只读方式显示各服务器定时计划。请选择一台服务器来编辑其定时计划。</p>${sections}`;
  host.querySelectorAll("button[data-manage-schedule]").forEach((button) =>
    button.addEventListener("click", () => {
      context.selectServer(button.dataset.manageSchedule);
      location.reload();
    }),
  );
}

function syncCurrent() {
  current = data ? data[target] : null;
}

function fields() {
  const base = {
    enabled: U.$("#schedEnabled", rootEl).checked,
    cron: U.$("#schedCron", rootEl).value.trim(),
    skipIfRunning: U.$("#schedSkip", rootEl).checked,
    excludedAccountIndexes: U.$$(
      "input[data-exclude-account]:checked",
      rootEl,
    ).map((input) => Number(input.dataset.excludeAccount)),
  };
  if (target === "local") {
    base.misfirePolicy = U.$("#schedMisfire", rootEl).value;
    base.misfireGraceMinutes = Number(U.$("#schedGrace", rootEl).value);
    base.randomOffsetMinutes = Number(U.$("#schedOffset", rootEl).value);
  }
  return base;
}

function markDirty() {
  dirty = true;
  U.$("#schedSave", rootEl).disabled = !cronValid;
}

function paintTargetToggle() {
  const remoteBtn = U.$("#schedTargetRemote", rootEl);
  const localBtn = U.$("#schedTargetLocal", rootEl);
  if (!remoteBtn || !localBtn) return;

  remoteBtn.hidden = !data.remoteSupported;
  if (target === "remote" && !data.remoteSupported) target = "local";

  localBtn.setAttribute("aria-pressed", String(target === "local"));
  localBtn.classList.toggle("seg-btn--active", target === "local");
  remoteBtn.setAttribute("aria-pressed", String(target === "remote"));
  remoteBtn.classList.toggle("seg-btn--active", target === "remote");

  const bothActive = Boolean(
    data.local?.enabled && data.remote?.enabled && data.remoteSupported,
  );
  const warning = U.$("#schedDualWarning", rootEl);
  if (warning) warning.hidden = !bothActive;

  const note = U.$("#schedTargetNote", rootEl);
  if (note) {
    note.textContent =
      target === "remote"
        ? "Cron 运行在机器人容器内部 — 即使本面板离线也会触发，但容器停止时不会触发（因此没有错过补跑策略可配置）。"
        : "此定时器运行在仪表板自身进程中 — 需要仪表板容器在线才能触发，但可以按下方策略补跑错过的运行。";
  }
}

function paint() {
  descriptionSequence++;
  cronValid = false;
  syncCurrent();
  paintTargetToggle();

  const misfireGroup = U.$("#schedMisfireGroup", rootEl);
  if (misfireGroup) misfireGroup.hidden = target === "remote";
  const offsetGroup = U.$("#schedOffsetGroup", rootEl);
  if (offsetGroup) offsetGroup.hidden = target === "remote";
  U.$("#schedLoading", rootEl).hidden = true;

  if (!current) {
    U.$("#schedFormBody", rootEl).hidden = true;
    U.$("#schedUnavailable", rootEl).hidden = false;
    U.$("#schedSave", rootEl).disabled = true;
    return;
  }
  U.$("#schedFormBody", rootEl).hidden = false;
  U.$("#schedUnavailable", rootEl).hidden = true;

  U.$("#schedEnabled", rootEl).checked = Boolean(current.enabled);
  U.$("#schedCron", rootEl).value = current.cron || "";
  U.$("#schedSkip", rootEl).checked = current.skipIfRunning !== false;
  if (target === "local") {
    U.$("#schedMisfire", rootEl).value = current.misfirePolicy || "skip";
    U.$("#schedGrace", rootEl).value = current.misfireGraceMinutes || 60;
    U.$("#schedGraceField", rootEl).hidden =
      U.$("#schedMisfire", rootEl).value !== "grace-period";
    U.$("#schedOffset", rootEl).value =
      current.randomOffsetMinutes == null ? 15 : current.randomOffsetMinutes;
  }
  renderAccountExclusions();

  U.$("#schedNext", rootEl).textContent = current.enabled
    ? current.nextRunAt
      ? U.fmtDateTime(current.nextRunAt)
      : "未安排"
    : "已停用";

  if (target === "local") {
    U.$("#schedLast", rootEl).textContent = current.lastTriggeredAt
      ? U.fmtDateTime(current.lastTriggeredAt)
      : "\u2013";
    U.$("#schedResult", rootEl).textContent = lastResultLabel(current.lastResult);
  } else {
    U.$("#schedLast", rootEl).textContent = "\u2013";
    U.$("#schedResult", rootEl).textContent =
      "此处不跟踪 — 请查看运行记录页。";
  }

  const excluded = current.excludedAccountIndexes || [];
  U.$("#schedExcluded", rootEl).textContent = excluded.length
    ? excluded.map((index) => `ACCOUNT_${index}`).join(", ")
    : "无";

  const tzLabel = U.$("#schedTz", rootEl);
  if (target === "local") {
    const offset = current.timezoneOffsetMinutes;
    const sign = offset >= 0 ? "+" : "-";
    const abs = Math.abs(offset || 0);
    tzLabel.textContent =
      offset == null
        ? "\u2013"
        : `UTC${sign}${String(Math.floor(abs / 60)).padStart(2, "0")}:${String(abs % 60).padStart(2, "0")}`;
  } else {
    tzLabel.textContent = current.timezone || "\u2013";
  }

  dirty = false;
  U.$("#schedSave", rootEl).disabled = true;
  describe(current.cron || "");
}

function renderAccountExclusions() {
  const host = U.$("#schedAccounts", rootEl);
  if (!host) return;
  if (!accountOptions.length) {
    host.innerHTML =
      '<p class="empty-note">没有可用的已配置账号。</p>';
    return;
  }
  const excluded = new Set(current?.excludedAccountIndexes || []);
  host.innerHTML = accountOptions
    .map(
      (account) => `<label class="check check--row">
                <input type="checkbox" data-exclude-account="${account.index}" ${excluded.has(account.index) ? "checked" : ""}>
                <span>排除 <strong>ACCOUNT_${account.index}</strong> — ${U.escapeHtml(account.email)}</span>
            </label>`,
    )
    .join("");
  U.$$("input[data-exclude-account]", host).forEach((input) =>
    input.addEventListener("change", markDirty),
  );
}

async function describe(expr) {
  const out = U.$("#schedDesc", rootEl);
  const sequence = ++descriptionSequence;
  cronValid = false;
  U.$("#schedSave", rootEl).disabled = true;
  if (!expr) {
    out.textContent = "请输入 5 段式 Cron 表达式。";
    out.className = "sched-desc";
    return;
  }
  try {
    const res = await context.api.describeCron(expr);
    if (sequence !== descriptionSequence) return;
    cronValid = res.valid;
    out.textContent = res.valid ? res.description : res.error;
    out.className = `sched-desc ${res.valid ? "sched-desc--ok" : "sched-desc--bad"}`;
    U.$("#schedSave", rootEl).disabled = !res.valid || !dirty;
  } catch (error) {
    if (sequence !== descriptionSequence) return;
    out.textContent = `无法验证 Cron：${error.message}`;
    out.className = "sched-desc sched-desc--bad";
    U.$("#schedSave", rootEl).disabled = true;
  }
}

export default {
  id: "schedule",
  label: "定时计划",
  interval: 30000,

  mount(root, ctx) {
    rootEl = root;
    context = ctx;
    root.innerHTML = `
            <section class="panel" aria-labelledby="sched-heading">
                <div class="panel-head">
                    <h2 id="sched-heading">自动运行</h2>
                    <span class="panel-sub">提供两种定时器 — 请选择适合你的方式</span>
                </div>

                <div class="seg" id="schedTargetToggle" role="radiogroup" aria-label="定时器位置">
                    <button type="button" class="seg-btn seg-btn--active" id="schedTargetLocal" data-target="local" aria-pressed="true">${U.escapeHtml(TARGET_LABEL.local)}</button>
                    <button type="button" class="seg-btn" id="schedTargetRemote" data-target="remote" aria-pressed="false" hidden>${U.escapeHtml(TARGET_LABEL.remote)}</button>
                </div>
                <p class="hint" id="schedTargetNote"></p>
                <p class="empty-note chart-empty" id="schedDualWarning" hidden>
                    &#9888; 两个定时器当前都已启用 — 运行可能重复触发。请在下方禁用其中一个。
                </p>

                <p class="empty-note" id="schedLoading">正在加载定时计划…</p>
                <div class="form" id="schedFormBody" hidden>
                    <label class="check check--row">
                        <input type="checkbox" id="schedEnabled">
                        <span><strong>启用</strong> — 按下方计划触发运行</span>
                    </label>

                    <div id="schedMisfireGroup">
                        <label class="field">
                            <span>仪表板离线期间错过运行时</span>
                            <select id="schedMisfire" class="input">
                                <option value="skip">跳过</option>
                                <option value="run-on-startup">启动后补跑一次</option>
                                <option value="grace-period">仅在宽限期内补跑</option>
                            </select>
                        </label>

                        <label class="field" id="schedGraceField" hidden>
                            <span>宽限期（分钟）</span>
                            <input id="schedGrace" class="input" type="number" min="1" max="1440" value="60">
                        </label>
                    </div>

                    <fieldset class="field">
                        <legend>排除账号</legend>
                        <div id="schedAccounts" class="schedule-account-list">
                            <p class="empty-note">正在加载已配置账号…</p>
                        </div>
                    </fieldset>

                    <label class="field" id="schedOffsetGroup">
                        <span>随机延迟上限（分钟，0-60）</span>
                        <input id="schedOffset" class="input" type="number" min="0" max="60" step="1" value="15">
                    </label>
                    <p class="hint">每次触发会在计划时间后随机延迟 0 到该分钟数再运行，避免每天固定同一秒登录。填 0 表示不延迟；机器人容器端对应 MIN_SLEEP_MINUTES / MAX_SLEEP_MINUTES。</p>

                    <label class="field">
                        <span>Cron 表达式</span>
                        <input id="schedCron" class="input input--mono" type="text" placeholder="0 9 * * *"
                               spellcheck="false" autocomplete="off" aria-describedby="schedDesc">
                    </label>
                    <p class="sched-desc" id="schedDesc"></p>

                    <div class="preset-row" id="schedPresets">
                        ${PRESETS.map(
      ([label, expr]) =>
        `<button type="button" class="chip-btn" data-cron="${U.escapeAttr(expr)}" title="${U.escapeAttr(expr)}">${U.escapeHtml(label)}</button>`,
    ).join("")}
                    </div>

                    <label class="check check--row">
                        <input type="checkbox" id="schedSkip">
                        <span><strong>已在运行时跳过</strong> — 不要在正在运行的任务上再启动一次</span>
                    </label>

                    <div class="form-actions">
                        <button type="button" id="schedSave" class="btn btn-primary" disabled>保存计划</button>
                        <button type="button" id="schedReset" class="btn">放弃更改</button>
                    </div>
                </div>
                <p class="empty-note" id="schedUnavailable" hidden>
                    无法读取此定时器的当前状态。它会自动刷新 — 如果一直如此，
                    请检查机器人的 Control API 是否可达，以及是否设置了 API_ALLOW_SCHEDULE_WRITE（如需在此编辑）。
                </p>
            </section>

            <section class="panel" aria-labelledby="sched-state-heading">
                <div class="panel-head"><h2 id="sched-state-heading">当前状态</h2></div>
                <dl class="kv">
                    <div><dt>下次运行</dt><dd id="schedNext">\u2013</dd></div>
                    <div><dt>上次触发</dt><dd id="schedLast">\u2013</dd></div>
                    <div><dt>上次结果</dt><dd id="schedResult">\u2013</dd></div>
                    <div><dt>排除账号</dt><dd id="schedExcluded">\u2013</dd></div>
                    <div><dt>时区</dt><dd id="schedTz">\u2013</dd></div>
                </dl>
                <p class="hint">时间按定时器自身的时区计算（仪表板：其 <code>TZ</code>；
                机器人容器：其自身的 <code>TZ</code>）。如果定时器所在主机离线，本地定时器会在启动时
                应用错过的补跑策略 — 容器定时器则单纯不会触发。</p>
            </section>`;
    const single = document.createElement("div");
    single.id = "scheduleSingleServer";
    single.dataset.targetContent = "";
    while (root.firstChild) single.appendChild(root.firstChild);
    const all = document.createElement("div");
    all.id = "scheduleAllServers";
    all.dataset.targetContent = "";
    all.hidden = true;
    root.append(all, single);

    const cronInput = U.$("#schedCron", root);
    const describeInput = U.debounce(() => describe(cronInput.value.trim()), 250);
    cronInput.addEventListener("input", () => {
      descriptionSequence++;
      cronValid = false;
      markDirty();
      describeInput();
    });
    U.$("#schedEnabled", root).addEventListener("change", markDirty);
    U.$("#schedSkip", root).addEventListener("change", markDirty);
    U.$("#schedMisfire", root).addEventListener("change", (event) => {
      U.$("#schedGraceField", root).hidden =
        event.target.value !== "grace-period";
      markDirty();
    });
    U.$("#schedGrace", root).addEventListener("input", markDirty);
    U.$("#schedOffset", root).addEventListener("input", markDirty);

    U.$("#schedPresets", root).addEventListener("click", (e) => {
      const btn = e.target.closest("button[data-cron]");
      if (!btn) return;
      cronInput.value = btn.dataset.cron;
      markDirty();
      describe(btn.dataset.cron);
    });

    U.$("#schedTargetToggle", root).addEventListener("click", (e) => {
      const btn = e.target.closest("button[data-target]");
      if (!btn || btn.hidden) return;
      const next = btn.dataset.target;
      if (next === target) return;
      if (
        dirty &&
        !window.confirm("放弃未保存的更改并切换定时器？")
      ) {
        return;
      }
      target = next;
      paint();
    });

    U.$("#schedReset", root).addEventListener("click", () => paint());

    U.$("#schedSave", root).addEventListener("click", async () => {
      const patch = fields();
      const btn = U.$("#schedSave", root);
      if (
        accountOptions.length &&
        patch.excludedAccountIndexes.length >= accountOptions.length
      ) {
        U.toast("定时运行必须至少包含一个账号。", "error");
        return;
      }
      btn.disabled = true;
      saving = true;
      refreshSequence++;
      try {
        data = await ctx.api.forServer(ctx.selectedServer()).saveSchedule(patch, target);
        paint();
        U.toast(
          patch.enabled
            ? `定时计划已启用（${TARGET_LABEL[target]}）。`
            : `定时计划已停用（${TARGET_LABEL[target]}）。`,
          "success",
        );
        ctx.invalidate();
      } catch (e) {
        btn.disabled = false;
        U.toast(e.message, "error");
      } finally {
        saving = false;
      }
    });
  },

  async refresh(ctx) {
    context = ctx;
    const selectedId = ctx.selectedServer?.() || "";
    const allHost = U.$("#scheduleAllServers", rootEl);
    const singleHost = U.$("#scheduleSingleServer", rootEl);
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
      const sequence = ++refreshSequence;
      allScheduleGroups = await Promise.all(servers.map(async (server) => {
        try {
          const schedule = await ctx.api.forServer(server.id).schedule();
          return { server, schedule };
        } catch (error) {
          return { server, error: error.message };
        }
      }));
      if (sequence === refreshSequence && !dirty && !saving) renderAllSchedules();
      return;
    }
    if (dirty || saving) return;
    const sequence = ++refreshSequence;
    let scheduleResp;
    let accountsPayload;
    try {
      [scheduleResp, accountsPayload] = await Promise.all([
        ctx.api.forServer(selectedId).schedule(),
        ctx.api.forServer(selectedId).accounts(0),
      ]);
    } catch (error) {
      if (sequence === refreshSequence && !dirty && !saving) {
        U.$("#schedLoading", rootEl).hidden = true;
        U.$("#schedFormBody", rootEl).hidden = true;
        U.$("#schedUnavailable", rootEl).hidden = false;
      }
      throw error;
    }
    if (sequence !== refreshSequence || dirty || saving) return;
    data = scheduleResp;

    // Land on whichever scheduler is actually doing something, the first
    // time we have real data to look at. Only ever runs once — after that,
    // whatever the person clicked wins, including on later refreshes.
    if (!initialTargetChosen) {
      initialTargetChosen = true;
      target =
        data.remoteSupported && data.remote?.enabled && !data.local?.enabled
          ? "remote"
          : "local";
    }

    accountOptions = (accountsPayload.accounts || []).filter(
      (account) => account.configured && Number.isInteger(account.index),
    );
    paint();
  },

  canChangeServer() {
    if (saving) {
      U.toast("请等待定时计划保存完成。", "warn");
      return false;
    }
    return !dirty || window.confirm("放弃未保存的定时计划更改并切换服务器？");
  },
};
