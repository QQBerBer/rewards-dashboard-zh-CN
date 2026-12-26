import * as U from "../util.js";

function platformName(p) {
  return ({ desktop: "桌面端", mobile: "移动端" })[p] || p;
}

let rootEl = null;
let context = null;
let diagnosticGroups = null;
let open = null;

let sessionGroups = null;
let clearing = new Set();

function render() {
  if (!rootEl || !diagnosticGroups) return;

  const list = U.$("#diagList", rootEl);
  const entries = diagnosticGroups.flatMap((group) =>
    (group.payload?.entries || []).map((entry) => ({ ...entry, server: group.server })),
  );
  const count = entries.length;
  U.$("#diagMeta", rootEl).textContent = `共 ${diagnosticGroups.length} 台服务器，${count} 个错误快照`;
  if (!diagnosticGroups.length) {
    list.innerHTML = '<li class="empty-note">尚未配置已启用的服务器。</li>';
    return;
  }

  list.innerHTML = diagnosticGroups.map((group) => {
    const serverEntries = entries.filter((entry) => entry.server.id === group.server.id);
    if (group.error) {
      return `<li class="server-group-heading">${U.escapeHtml(group.server.name)}</li><li class="notice notice--warn">${U.escapeHtml(group.error)}</li>`;
    }
    if (!serverEntries.length) {
      return `<li class="server-group-heading">${U.escapeHtml(group.server.name)}</li><li class="empty-note">该服务器没有错误快照。</li>`;
    }
    return `<li class="server-group-heading">${U.escapeHtml(group.server.name)}</li>` + serverEntries
      .map((entry) => {
      const entryKey = `${entry.server.id}|${entry.name}`;
      const isOpen = open === entryKey;
      const badges = [
        entry.hasScreenshot ? '<span class="tag-mini">截图</span>' : "",
        entry.hasError ? '<span class="tag-mini">error.txt</span>' : "",
        entry.hasHtml ? '<span class="tag-mini">dump.html</span>' : "",
      ].join("");

      const firstLine =
        (entry.error || "").split("\n").find((l) => l.trim()) ||
        "未捕获错误文本。";

      const body = isOpen
        ? `<div class="diag-body">
                    ${entry.hasError
          ? `<pre class="diag-pre">${U.escapeHtml(entry.error || "")}</pre>`
          : '<p class="empty-note">该快照中没有 error.txt。</p>'
        }
                    ${entry.hasScreenshot
          ? `<a class="diag-shot" href="${U.escapeAttr(diagUrl(entry.server.id, entry.name, "screenshot.png"))}" target="_blank" rel="noopener">
                                 <img src="${U.escapeAttr(diagUrl(entry.server.id, entry.name, "screenshot.png"))}" alt="${U.escapeAttr(entry.name)} 失败时的截图" loading="lazy">
                               </a>`
          : ""
        }
                    ${entry.hasHtml
          ? `<p><a class="btn btn-small" href="${U.escapeAttr(diagUrl(entry.server.id, entry.name, "dump.html"))}" download>下载 dump.html</a></p>`
          : ""
        }
                   </div>`
        : "";

      return `<li class="diag-item">
                <button type="button" class="diag-head" data-diag="${U.escapeAttr(entryKey)}" aria-expanded="${isOpen}">
                    <span class="diag-when">${U.escapeHtml(U.fmtDateTime(entry.createdAt))}</span>
                    <span class="diag-name">${U.escapeHtml(entry.name)}</span>
                    <span class="diag-badges">${badges}</span>
                    <span class="exit-chevron" aria-hidden="true">${isOpen ? "\u25BE" : "\u25B8"}</span>
                </button>
                ${isOpen ? body : `<p class="diag-preview">${U.escapeHtml(String(firstLine || "").slice(0, 180))}</p>`}
            </li>`;
    }).join("");
  }).join("");

  list.querySelectorAll("button[data-diag]").forEach((btn) =>
    btn.addEventListener("click", () => {
      open = open === btn.dataset.diag ? null : btn.dataset.diag;
      render();
    }),
  );
}

function diagUrl(serverId, name, file) {
  return context.api.forServer(serverId).diagnosticFile(name, file);
}

// sessions

async function clearSession(serverId, email) {
  if (!context) return;
  const serverName = sessionGroups?.find((group) => group.server.id === serverId)?.server.name || serverId;
  const confirmed = window.confirm(
    `清除 ${email} 在 ${serverName} 上的已保存会话？\n\n这会立即使该账号退出登录 — 下次运行需要重新登录（如果使用了两步验证，还需重新批准）。`,
  );
  if (!confirmed) return;

  const key = `${serverId}|${email.toLowerCase()}`;
  clearing.add(key);
  renderSessions();
  try {
    await context.api.forServer(serverId).clearSession(email);
    context.toast(`已清除 ${email} 在 ${serverName} 上的会话。`, "success");
    context.invalidate();
    await context.refresh();
  } catch (e) {
    context.toast(e.message, e.status === 409 ? "warn" : "error");
  } finally {
    clearing.delete(key);
    renderSessions();
  }
}

function renderSessions() {
  if (!rootEl) return;
  const list = U.$("#sessionCardList", rootEl);
  if (!list) return;

  if (!sessionGroups) {
    list.innerHTML = '<p class="empty-note" style="padding:1.25rem">加载中…</p>';
    return;
  }

  if (!sessionGroups.length) {
    list.innerHTML =
      '<p class="empty-note" style="padding:1.25rem">尚未配置已启用的服务器。</p>';
    return;
  }

  list.innerHTML = sessionGroups.map((group) => {
    const accounts = (group.accounts?.accounts || []).filter((account) => account.configured);
    if (!group.accounts || !group.sessions) {
      return `<h3 class="server-group-heading">${U.escapeHtml(group.server.name)}</h3><p class="notice notice--warn">${U.escapeHtml(group.sessionError || "无法加载会话信息。")}</p>`;
    }
    if (!accounts.length) {
      return `<h3 class="server-group-heading">${U.escapeHtml(group.server.name)}</h3><p class="empty-note">未找到已配置账号。</p>`;
    }
    const cards = accounts.map((a) => {
      a = { ...a, server: group.server, sessions: group.sessions.sessions || [] };
      const sessions = a.sessions.filter((session) => session.email.toLowerCase() === a.email.toLowerCase());
      const hasSessions = sessions.length > 0;
      const latest = sessions.reduce(
        (max, s) => (!max || s.updatedAt > max ? s.updatedAt : max),
        null,
      );
      const meta = hasSessions
        ? `${sessions.map((s) => U.escapeHtml(platformName(s.platform))).join(" \u00b7 ")} \u00b7 更新于 ${U.escapeHtml(U.fmtRelative(latest))}`
        : "无已保存会话";

      const isClearing = clearing.has(`${a.server.id}|${a.email.toLowerCase()}`);
      const running = Boolean(context?.statusFor(a.server.id)?.botRunning);
      const disabled = !hasSessions || running || isClearing;
      const title = running
        ? "机器人空闲时才能清除会话"
        : !hasSessions
          ? "该账号还没有保存任何会话"
          : "";

      return `<div class="session-card">
                <div class="session-card-info">
                    <span class="session-card-email">${U.escapeHtml(a.email)}${a.index != null ? ` <span class="tag-mini">ACCOUNT_${a.index}</span>` : ""}</span>
                    <span class="session-card-meta">${meta}</span>
                </div>
                <button type="button" class="btn btn-danger btn-small" data-clear-session="${U.escapeAttr(a.email)}" data-server-id="${U.escapeAttr(a.server.id)}"
                    ${disabled ? "disabled" : ""} ${title ? `title="${U.escapeAttr(title)}"` : ""}>
                    ${isClearing ? "清除中\u2026" : "清除会话"}
                </button>
            </div>`;
    }).join("");
    return `<h3 class="server-group-heading">${U.escapeHtml(group.server.name)}</h3>${cards}`;
  }).join("");

  list.querySelectorAll("button[data-clear-session]").forEach((btn) =>
    btn.addEventListener("click", () =>
      clearSession(btn.dataset.serverId, btn.dataset.clearSession),
    ),
  );
}

export default {
  id: "diagnostics",
  label: "诊断",
  interval: 30000,

  mount(root, ctx) {
    rootEl = root;
    context = ctx;
    root.innerHTML = `
            <section class="panel" aria-labelledby="sessions-heading">
                <div class="panel-head">
                    <h2 id="sessions-heading">会话管理</h2>
                    <span class="panel-sub">清除会话可以解决大多数常见登录问题</span>
                </div>
                <p class="notice notice--warn">
                    清除会话会立即使该账号退出登录，下次运行需要重新登录
                    — 如果使用了两步验证还需重新批准。只有在确实遇到
                    该账号的登录问题时才应清除会话。
                </p>
                <div class="session-card-list" id="sessionCardList">
                    <p class="empty-note" style="padding:1.25rem">加载中…</p>
                </div>
            </section>

            <section class="panel" aria-labelledby="diag-heading">
                <div class="panel-head">
                    <h2 id="diag-heading">错误快照</h2>
                    <span class="panel-sub" id="diagMeta"></span>
                    <button type="button" id="diagRefresh" class="btn btn-small">刷新</button>
                </div>
                <ul class="diag-list" id="diagList">
                    <li class="empty-note">加载中…</li>
                </ul>
            </section>`;

    U.$("#diagRefresh", root).addEventListener("click", () =>
      this.refresh(ctx),
    );
  },

  async refresh(ctx) {
    context = ctx;
    const selectedId = ctx.selectedServer?.() || "";
    let connections;
    try {
      connections = (await ctx.api.connections()).connections || [];
    } catch (error) {
      U.$("#diagList", rootEl).innerHTML = `<li class="notice notice--warn">${U.escapeHtml(error.message)}</li>`;
      U.$("#sessionCardList", rootEl).innerHTML = `<p class="notice notice--warn">${U.escapeHtml(error.message)}</p>`;
      return;
    }
    const servers = connections.filter((server) =>
      server.enabled && (!selectedId || server.id === selectedId),
    );
    const groups = await Promise.all(servers.map(async (server) => {
      const client = ctx.api.forServer(server.id);
      const results = await Promise.allSettled([
        client.diagnostics(),
        client.accounts(),
        client.sessions(),
      ]);
      return {
        server,
        payload: results[0].status === "fulfilled" ? results[0].value : null,
        accounts: results[1].status === "fulfilled" ? results[1].value : null,
        sessions: results[2].status === "fulfilled" ? results[2].value : null,
        error: results[0].status === "rejected" ? results[0].reason.message : null,
        sessionError: results.slice(1).find((result) => result.status === "rejected")?.reason.message || null,
      };
    }));
    diagnosticGroups = groups.map(({ server, payload, error }) => ({ server, payload, error }));
    sessionGroups = groups;
    render();
    renderSessions();
  },

  redraw() {
    render();
    renderSessions();
  },

  onState(state, ctx) {
    context = ctx;
    renderSessions();
  },
};