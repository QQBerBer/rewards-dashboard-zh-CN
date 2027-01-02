# Rewards Dashboard（中文版）

[mgrimace/rewards-dashboard](https://github.com/mgrimace/rewards-dashboard) v2.4.1 的中文界面版，界面文字翻成了中文，并补充了默认安全（默认只监听本机、端口默认只绑 127.0.0.1、未登录不允许监听非本机地址）和定时防重复触发等调整。配合 microsoft-rewards-script 使用，在浏览器里看积分、运行记录，启停和定时运行，改配置。

分支：`zh-cn-v2.4.1` 是当前版本，`zh-cn-v1.3.7` 是旧版存档，`main` 是上游原版。

部署和上游一样，看下面的使用手册和 `compose.yaml`。想和脚本一起一键部署的，可以看 [microsoft-rewards-zh-CN](https://github.com/QQBerBer/microsoft-rewards-zh-CN)。

注意 `data/` 和 `.env` 里有账号、令牌这些东西，别提交到仓库，也别发给别人。

原项目 MIT 许可，版权归原作者。

---

# 使用手册

这是一个配合 [microsoft-rewards-script](https://github.com/thenetsky/microsoft-rewards-script) 使用的控制面板，完全通过脚本的[控制接口](https://github.com/thenetsky/microsoft-rewards-script/tree/v4/scripts/api)（`API_MODE=true`）以 HTTP 通信。它会在 `http://<主机地址>:8890` 显示账号状态、积分总额与趋势，并可以启动、停止、定时运行以及编辑脚本配置。

## 截图

| 桌面端 | 移动端 |
| --- | --- |
| ![桌面端截图](./docs/Screenshot-dash.png) | ![移动端截图](./docs/Screenshot-mobile.png) |

## 功能

- **数据只存在本地**——所有数据都保存在本机，账号数据归你自己所有。
- **账号总览**——每个账号的积分、运行状态以及错误高亮。
- **估值**——在总览页用 `积分 | 金额` 切换，按你在每台服务器上设置的货币和兑换比例显示预估金额。
- **积分累积条**——按账号以每日方块展示趋势和错误，带周分隔线；鼠标悬停可查看具体日期、积分和总数。
- **免密登录码**——显示免密码登录的两位验证码并带 60 秒倒计时，不会错过日志里的验证码。
- **历史记录**——解析出的事件保存在本地 SQLite 数据库中，重启后仍在，不依赖脚本自身的内存日志缓冲。
- **多服务器支持**——可以添加并管理多台脚本后端服务器。
- **主题支持**——内置 Nord、Dracula、Catppuccin、Gruvbox、Tokyo Night 等主题。
- **自适应**——提供简化的移动端视图。

## 快速开始（Docker）

1. 在脚本端启用控制接口——在 `microsoft-rewards-script` 服务上设置 `API_MODE=true` 和 `API_TOKEN=<一串长随机字符串>`，并开放 `3010` 端口。

> [!CAUTION]
> 以下脚本端权限是可选的：`API_ALLOW_CONFIG_WRITE=true` 允许修改配置，`API_ALLOW_CONFIG_REVEAL=true` 允许查看配置里的敏感值，`API_ALLOW_SCHEDULE_WRITE=true` 允许修改脚本容器的定时计划。只启用你需要的权限；这些开关不是启动面板的必要条件。

2. 查看本仓库的 `compose.yaml`，把 `API_TOKEN`（写在同一目录的 `.env` 里）设成同一个令牌，用于首次连接。
3. 构建并启动容器：`docker compose up -d --build`（`compose.yaml` 使用本地源码构建，镜像名为 `rewards-dashboard:zh-cn`，不会拉取上游英文镜像）。
4. 在本机浏览器访问 `http://127.0.0.1:8890`，在「连接」页管理服务器。默认只绑定宿主机 `127.0.0.1`，局域网访问需要显式设置 `DASHBOARD_BIND_IP=0.0.0.0` 并同时配置面板登录。

> [!WARNING]
> 两个服务需要在同一个 Docker 网络里，面板才能通过容器名访问控制接口。
> 最简单的做法是把完整的 rewards-dashboard 服务复制进脚本的 `compose.yaml`，参考 [sample-stack-compose.yaml](sample-stack-compose.yaml)。
> 另一种做法是创建一个 Docker 网络（例如 `rewards`），并在脚本和面板的 `compose.yaml` 中都加上下面的配置：

```yaml
  networks:
    - rewards

networks:
  rewards:
    driver: bridge
    external: true
```

## 快速开始（本机运行）

需要 Node.js 22.13 及以上（用到内置的 `node:sqlite`），无需安装任何 npm 依赖包。

```bash
# 在脚本仓库目录下
API_TOKEN=some-long-random-string node scripts/api/server.js
```

然后让面板连接到它——`CONTROL_API_TOKEN` 必须与控制接口的 `API_TOKEN` 相同：

```bash
cd rewards-dashboard
cp env.example .env       # 填写初始的 CONTROL_API_URL 与 CONTROL_API_TOKEN
npm start                 # http://localhost:8890
```

> [!NOTE]
> `.env` 里的连接只在首次启动时导入，导入后显示为「默认服务器」；之后在「连接」页里修改。

> [!WARNING]
> 升级前请先停止旧面板。迁移前会自动在数据目录生成 `dashboard-before-multiserver-*.sqlite` 备份；自定义过的数据结构可能需要手动迁移。

## 登录验证与访问范围

面板登录保护由 `DASHBOARD_USERNAME` 和 `DASHBOARD_PASSWORD` 单独配置，两项都非空时才启用基础认证。这不会关闭面板与控制接口之间的认证：每个保存的连接令牌仍必须与控制接口的 `API_TOKEN` 一致。

- 直接运行 `npm start` / `node server.js` 时默认 `HOST=127.0.0.1`，只有本机能访问；如果显式把 `HOST` 设成非本机地址却没有设置登录用户名和密码，服务会拒绝启动。
- Docker 部署时容器内监听 `0.0.0.0`，但 `compose.yaml` 默认只把宿主机 `127.0.0.1:8890` 映射到容器；局域网访问需要显式设置 `DASHBOARD_BIND_IP=0.0.0.0` 并同时设置 `DASHBOARD_USERNAME` / `DASHBOARD_PASSWORD`。`compose.yaml` 和 `sample-stack-compose.yaml` 都会把 `DASHBOARD_BIND_IP` 同时用于宿主机端口映射和容器环境变量，如果它不是回环地址又没有设置登录用户名和密码，面板会直接拒绝启动（不再只是打印警告）。
- 同一 Docker 网络里的其他容器、或宿主机上的反向代理，可以绕过宿主机端口绑定直接访问容器内的 8890 端口；这类部署必须自己设置 `DASHBOARD_USERNAME` / `DASHBOARD_PASSWORD`，并限制同网络容器和反向代理的访问。如果反向代理对外终止 HTTPS，反代到面板这一段通常是明文 HTTP（Basic 凭据和令牌都会明文经过这一段），请让反代和面板在同一台机器或可信内网内通信。
- 旧版本升级提醒：旧模板把端口写成了 `8890:8890`（所有网卡）且默认无登录；升级后请核对 `compose.yaml` 与 `.env`，不要直接把旧配置原样沿用。脚本容器启动脚本会校验 `TZ` 与 `CRON_SCHEDULE`，旧 `.env` 里写错的值会导致容器无法启动，请先核对。
- 登录失败限速：同一来源（只认 TCP 连接地址，不信任转发头）10 分钟内连续输错 5 次会临时锁定 15 分钟（HTTP 429 + `Retry-After`）。锁定期间正确密码同样会被拒绝；反代或 NAT 后所有访问者共用来源 IP，一人输错五次会让所有人一起被锁，建议在反代层另做访问控制。重启面板可清空内存计数，分布式慢速爆破不在防护范围内；它只能拖慢在线爆破，不能替代强密码，开放局域网或反代时请在反代层强制 HTTPS。
- 响应安全头：所有页面和 API 都带只允许本站资源的 CSP（样式仍放行内联样式属性，禁止被嵌入）、`X-Frame-Options: DENY`、`X-Content-Type-Options: nosniff`、`Referrer-Policy: no-referrer` 和 `Permissions-Policy`。注意 `frame-ancestors 'none'` / `X-Frame-Options: DENY` 会阻止把面板嵌进 Home Assistant 等第三方页面。
- 地址拦截：连接页保存的控制 API 地址和实际请求前都会拦截云元数据/链路本地地址（如 `169.254.169.254`、`100.100.100.200`、`metadata.google.internal`、`fd00:ec2::254`），并拦截解析到这些地址的主机名；校验通过后把解析到的 IP 固定给本次连接，避免 DNS 重绑定，同时不跟随 HTTP 重定向（3xx 直接报错）。本机 `127.0.0.1`、Docker 服务名和常规私网控制接口地址仍然允许。
- 主题文件只允许 `public/themes/` 下合法的 `*Theme.ts` 文件名，并做 `path.relative` 与真实路径校验，防止同前缀兄弟目录或符号链接绕过。
- 定时防重复：启用面板本地定时时会自动尝试停用机器人端（容器 cron / `schedule.json`）定时；没有远程定时写权限则拒绝启用并提示。反过来启用机器人端定时也会停用面板本地定时。
- 离线资源：Phosphor 图标 CSS 与 woff2 字体已放在 `public/vendor/phosphor/`（附 MIT 许可证），Service Worker 只缓存本站资源，CSP 不再放行任何外部 CDN，断网也能正常显示图标。
- 非 root 运行与升级：面板镜像固定使用 `node:24-slim` 的 digest，并以容器内 `node` 用户（UID 1000）运行。Linux 上旧的 `./data` 若由 root 创建，升级后可能无法写数据库，请先执行 `sudo chown -R 1000:1000 ./data`（Windows Docker Desktop 一般不需要）。
- 防漂移：仓库根目录 `SOURCE_MANIFEST.json` 记录面板源码哈希，CI 运行 `node scripts/check-dashboard-source.js` 校验；修改面板源码后需执行 `node scripts/check-dashboard-source.js --write` 并同步到合并仓库。

> [!CAUTION]
> 令牌在 SQLite 中是明文保存的；请保护好数据目录、`.env`、Docker 宿主机和备份；如果面板可被他人访问，请启用登录验证。

## 可选的接口开关

有三个功能由接口端控制，默认关闭：

| 在控制接口上设置 | 解锁的功能 |
| --- | --- |
| `API_ALLOW_CONFIG_WRITE=true` | 「配置」页可以保存修改。不设置则配置为只读，保存会返回 403（页面上会提示）。 |
| `API_ALLOW_CONFIG_REVEAL=true` | 「配置」页的「显示敏感值」开关。不设置时，推送地址与令牌始终显示为 `***REDACTED***`；脱敏是白名单默认拒绝，未知字段也会显示为 `***REDACTED***`。 |
| `API_ALLOW_SCHEDULE_WRITE=true` | 「定时计划」页里的机器人端（容器 cron / `schedule.json`）定时可以修改；也是面板本地定时自动停用容器定时的前提，否则面板会拒绝启用本地定时并提示。 |

---

## 各页签说明

**连接**——添加、编辑、测试、启用、停用、排序和移除服务器。

> [!TIP]
> 每台服务器都可以选择设置货币和**积分兑换比例**。输入某个奖励所需积分和对应金额即可算出比例，也可以直接输入每单位积分值。总览页的 `积分 | 金额` 开关会按各账号积分显示预估奖励价值。

> [!TIP]
> 配置了多台服务器时，可在控制条中选择服务器来操作运行控制、定时计划、配置和诊断；总览会跟随所选服务器，选「全部服务器」时合并显示已启用的服务器；账号页会合并显示所有已启用服务器的账号。

> [!NOTE]
> 「连接」页还可以把单台服务器的数据导出为 `dashboard-single-server-*.sqlite` 备份。回滚时：先停止面板，把当前数据库及 `-wal`/`-shm` 文件移走，把备份或导出文件改名为 `dashboard.sqlite`，再在 `.env` 里配置该服务器。定时计划会保留。备份和导出文件可能包含敏感的历史数据；导出文件权限为 0600，但**包含该连接的访问令牌**，接口会同时返回警告，请按密码级别保管，不要上传或分享。

**总览**——统计卡片（账号数、总积分、上次运行、出错账号、下次定时）、运行进度和各账号行。

> [!TIP]
> 运行进行中时，如果至少有三次可比的已完成运行，总览和所选服务器的控制条会显示预计剩余时间。配置了多台服务器时，总览会分别显示每台服务器的进度、延迟和预计时间。预计时间会随着运行更新；修改账号、设置、随机延迟和登录验证都可能导致估算不准。如果到了预计时间还没结束，页面会改为提示本次运行比平时更久。

**账号**——列出所有已配置的账号，并与日志观察到的信息合并显示：当前余额、每日累积条、今日收益、成功/失败状态、当前连续天数、连续记录保护状态与剩余保护天数，以及详情抽屉（槽位、地区、语言、两步验证密钥、恢复邮箱、代理、历史累计）。账号保存在脚本的 `.env` 中，此页只做展示，不提供修改。

> [!TIP]
> 可以在「运行记录」和「日志」里查看保留的历史数据，或在账号页启用「包含已移除和已停用的服务器」；移除服务器会清空它的连接地址和令牌。

**日志**——通过 SSE 实时查看日志。支持按服务器和级别筛选、文本搜索、暂停（暂停期间继续缓冲）、自动滚动、加载更多、下载、清空。对于已移除或已停用的服务器，只能查看面板保留的解析结果，没有完整的原始日志。

**运行记录**——每日获得的积分（支持 14、30、90 天视图），以及按服务器筛选的运行历史表，带有「加载更早的运行」和「显示全部运行记录」按钮。还可以展开查看从各接口获取的进程退出记录；只存在于已移除接口中的退出记录在移除后无法查看。

**定时计划**——面板自带的定时功能。提供预设、实时校验并带中文说明的定时输入框、排除账号、错过补跑策略、「运行中则跳过」、下次/上次运行时间和上次结果；还可设置「随机延迟上限（0-60 分钟，默认 15）」，每次触发会在计划时间后随机延迟 0 到该分钟数再运行，填 0 关闭。定时配置保存在面板数据库中，到点后由面板代按控制接口的「开始运行」触发。机器人容器端对应环境变量 `MIN_SLEEP_MINUTES` / `MAX_SLEEP_MINUTES`（默认 5 / 50 分钟）。

> [!TIP]
> 用 Docker 部署时，可以选择「机器人容器（Docker cron）」选项，它允许修改后端脚本里保存的定时环境变量；需要在脚本端设置 `API_ALLOW_SCHEDULE_WRITE=true` 才会生效。

**配置**——脚本的 `config.json`。常用布尔开关提供快捷切换，另有原始 JSON 编辑器。保存时只发送你改动过的字段（增量补丁），而不是整份文件，所以页面上脱敏的敏感值不会覆盖真实值；如果你真的改了某个脱敏字段，保存会被拒绝并给出说明。脚本自身校验器返回的错误会直接显示在表单旁。

**诊断**——脚本的错误抓取，包含错误文本、截图和页面 HTML 转储，通过面板查看。

> [!TIP]
> 如果遇到登录问题，可以在诊断页清空某个账号的会话数据。

页签上方始终显示控制条：**开始运行**、**停止**、**重启**，以及 ⋮ 菜单里的**强制停止**和**关闭接口**。登录验证码出现在日志的瞬间，页面顶部就会显示它并带倒计时。

---

## 工作原理

**每台已启用服务器一条 SSE 连接，再分发给页面。** 每个控制接口都有独立的事件流、`Last-Event-ID` 游标和重连退避。面板在浏览器端只用一条流，收到事件后按来源服务器归类。

**两条数据通道。** 日志一方面实时推到浏览器，另一方面经解析器写入 SQLite（`lib/store.js`）。接口只在内存中保留 2000 行日志，进程结束就没了；面板的积分历史、运行记录、活动和定时计划在两个服务重启后都还在。

**实时积分。** 脚本每获得积分会打印余额和收益，接口把这些行汇总成实时统计（`GET /points`）。所以总览在运行过程中就能看到积分上涨，而不只是最终结果。账号结束时，实时统计会被 `ACCOUNT-END` 的权威数字替换。

**两套独立的认证。** 每个连接的令牌只由面板以 Bearer 方式发给对应的控制接口；浏览器访问则用可选的 `DASHBOARD_USERNAME` 与 `DASHBOARD_PASSWORD`。

**零依赖。** 图表是手写的内联 SVG（`public/charts.js`），颜色取自 CSS 变量，因此跟随主题且离线可用。

---

## 环境变量

| 变量 | 默认值 | 说明 |
| --- | --- | --- |
| `CONTROL_API_URL` | 无 | 初始连接地址；旧数据库回退用 `http://microsoft-rewards-script:3010` |
| `CONTROL_API_TOKEN` | 无 | 初始连接令牌；迁移后不再使用 |
| `DASHBOARD_USERNAME` | 无 | 可选的基础认证用户名；只有用户名和密码都设置时才启用认证；监听非本机地址时必须设置 |
| `DASHBOARD_PASSWORD` | 无 | 可选的基础认证密码；任一项留空即关闭登录（仅本机监听时允许） |
| `HOST` | `127.0.0.1` | 监听地址；Docker 内由 compose 设为 `0.0.0.0`，宿主机端口由 `compose.yaml` 的 `ports` 限制在 `127.0.0.1` |
| `DASHBOARD_BIND_IP` | `127.0.0.1` | 仅在 `compose.yaml` 中使用：宿主机端口绑定地址；局域网访问需显式设为 `0.0.0.0` 并配置登录 |
| `PORT` | `8890` | 监听端口 |
| `TZ` | `UTC` | 按天划分积分用，应该设置 |
| `DASHBOARD_TITLE` | `Microsoft Rewards` | 页头标题 |
| `POLL_MS` | `5000` | 状态轮询间隔（日志是推送的，不轮询） |
| `LOG_REPLAY` | `300` | 建立连接时重放的历史日志行数 |
| `DATA_DIR` | `./data` | `dashboard.sqlite` 所在目录，也是唯一会写入的目录；Docker 中为 `/data` |

---

## 常见问题

> [!TIP]
> 页面右下角页脚的「显示/隐藏邮箱地址」开关可以隐藏账号邮箱（例如截图时用）。

**提示「无法连接控制接口」**——面板打不开到接口的 TCP 连接。检查「连接」页里的地址。在 Docker 里，`localhost` 指的是面板自己的容器：请改用接口的服务名，或者配合 `extra_hosts` 使用 `host.docker.internal`。

**提示「控制接口拒绝了令牌」**——把连接令牌改成控制接口的 `API_TOKEN`。

**没有出现浏览器登录框**——`DASHBOARD_USERNAME` 和 `DASHBOARD_PASSWORD` 必须都非空；任一为空时故意关闭登录验证。默认只监听 `127.0.0.1`，本机访问不需要登录；如需局域网访问，请同时设置这两项。

**局域网里其他设备打不开**——默认只绑定 `127.0.0.1` 是有意的安全默认值。确认要开放时设置 `DASHBOARD_BIND_IP=0.0.0.0` 并配置 `DASHBOARD_USERNAME` / `DASHBOARD_PASSWORD`，不要把无登录的面板直接暴露出去。

**启用面板定时被拒绝**——面板检测到机器人端（容器 cron / `schedule.json`）仍在定时，但脚本端 `API_ALLOW_SCHEDULE_WRITE=false`，无法自动停用容器端定时。请在脚本 `.env` 里设为 `true` 并重启，或在机器人端手动关闭定时；同一时间只保留一个触发源。

**保存配置返回 403**——接口启动时没有设置 `API_ALLOW_CONFIG_WRITE=true`。

**每日积分条在错误的时间换日**——没有设置 `TZ`。

**定时任务没有触发**——检查定时页的错过补跑策略、排除账号和「上次结果」。

## 支持作者

如果觉得这个项目对你有帮助，可以考虑捐赠支持上游作者：

[![Donate with PayPal](https://img.shields.io/badge/PayPal-00457C?logo=paypal&logoColor=white)](https://www.paypal.com/cgi-bin/webscr?cmd=_donations&business=R4QX73RWYB3ZA)
[![Liberapay](https://img.shields.io/badge/Liberapay-F6C915?logo=liberapay&logoColor=black)](https://liberapay.com/cammarata.m/)
[![Ko-fi](https://img.shields.io/badge/Ko--fi-FF5E5B?logo=ko-fi&logoColor=white)](https://www.ko-fi.com/mgrimace)
