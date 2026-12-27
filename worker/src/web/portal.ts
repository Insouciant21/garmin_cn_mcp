import { buildSignedIngestHeaders } from "../crypto";
import { clearLoginFailures, registerLoginAttempt } from "../auth/login-rate-limit";
import { isSameOriginPost } from "./security";
import { enqueueSyncRequest, getPortalSnapshot, getSyncStatus } from "../repository";
import {
  acceptInviteAndCreateUser,
  authenticateUser,
  clearSessionCookie,
  createInviteLink,
  createWebSession,
  deleteWebSession,
  getSessionUser,
  getValidInvite,
  listAllUsersWithStats,
  listInvites,
  revokeInvite,
  rotateUserPat,
  saveUserGarminTokens,
  setUserStatus,
  wipeUserGarminData,
} from "../users";
import type { Env } from "../types";
import {
  buildDotAgentPromptPresets,
  DOT_EVENT_GUIDE,
  serializeJsonForHtmlScript,
} from "./agent-prompts";
import { esc, FAVICON_SVG, ICONS, renderAppShell, renderAuthShell, renderGaugeRing } from "./theme";

function redirect(location: string, cookie?: string): Response {
  const headers = new Headers({ Location: location });
  if (cookie) headers.append("Set-Cookie", cookie);
  return new Response(null, { status: 302, headers });
}

function formatDuration(seconds: number | null): string {
  if (seconds == null || !Number.isFinite(seconds) || seconds <= 0) return "—";
  const totalMin = Math.round(seconds / 60);
  const h = Math.floor(totalMin / 60);
  const m = totalMin % 60;
  return h > 0 ? `${h}h ${m}m` : `${m}m`;
}

function formatDistance(meters: number | null): string {
  if (meters == null || !Number.isFinite(meters) || meters <= 0) return "—";
  return `${(meters / 1000).toFixed(2)} km`;
}

function formatSportLabel(sport: string): string {
  const map: Record<string, string> = {
    running: "跑步",
    treadmill_running: "跑步机",
    trail_running: "越野跑",
    cycling: "骑行",
    indoor_cycling: "室内骑行",
    swimming: "游泳",
    lap_swimming: "泳池游泳",
    walking: "步行",
    hiking: "徒步",
    strength_training: "力量训练",
    tennis: "网球",
    tennis_v2: "网球",
    badminton: "羽毛球",
    basketball: "篮球",
    yoga: "瑜伽",
    elliptical: "椭圆机",
    rowing: "划船",
    fitness_equipment: "器械训练",
  };
  return map[sport] || sport.replaceAll("_", " ");
}

function renderTokenPill(status: string | null | undefined): string {
  if (status === "ok") {
    return `<span class="gc-pill gc-pill-ok"><span class="gc-pill-dot"></span>已连接</span>`;
  }
  if (!status || status === "unlinked") {
    return `<span class="gc-pill gc-pill-warn"><span class="gc-pill-dot"></span>未绑定</span>`;
  }
  return `<span class="gc-pill gc-pill-err"><span class="gc-pill-dot"></span>${esc(status)}</span>`;
}

async function callSyncAuth(
  env: Env,
  path: string,
  payload: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  const baseUrl = env.SYNC_AUTH_URL?.replace(/\/+$/, "");
  if (!baseUrl) {
    throw new Error("服务端尚未配置 SYNC_AUTH_URL，暂时无法进行网页自助绑定 Garmin");
  }
  const rawBody = JSON.stringify(payload);
  const headers = await buildSignedIngestHeaders(env.INGEST_SECRET, "POST", path, rawBody);
  const resp = await fetch(`${baseUrl}${path}`, {
    method: "POST",
    headers,
    body: rawBody,
  });
  const text = await resp.text();
  let data: Record<string, unknown>;
  try {
    data = JSON.parse(text) as Record<string, unknown>;
  } catch {
    throw new Error(`Garmin 认证服务返回异常 (HTTP ${resp.status})`);
  }
  if (!resp.ok) {
    throw new Error(String(data.error || data.detail || `认证失败 (HTTP ${resp.status})`));
  }
  return data;
}

export async function handleWebRoute(request: Request, env: Env): Promise<Response | null> {
  const url = new URL(request.url);
  const isHttps = url.protocol === "https:";
  const pathname = url.pathname;
  const isFormPostRoute =
    pathname === "/login" ||
    pathname === "/logout" ||
    pathname.startsWith("/admin") ||
    pathname.startsWith("/portal") ||
    /^\/invite\//.test(pathname);
  if (request.method === "POST" && isFormPostRoute && !isSameOriginPost(request)) {
    return new Response("Cross-origin form submission rejected", { status: 403 });
  }

  // 0. Favicon
  if (
    (pathname === "/favicon.svg" || pathname === "/favicon.ico") &&
    (request.method === "GET" || request.method === "HEAD")
  ) {
    return new Response(request.method === "HEAD" ? null : FAVICON_SVG, {
      status: 200,
      headers: {
        "Content-Type": "image/svg+xml; charset=utf-8",
        "Cache-Control": "public, max-age=86400",
      },
    });
  }

  // 1. Landing page
  if (pathname === "/") {
    const user = await getSessionUser(env.DB, request);
    const mcpUrl = env.MCP_RESOURCE || `${url.origin}/mcp`;
    return renderAuthShell({
      title: "首页",
      heading: "Garmin Connect MCP",
      subtitle: "私有亲友共享版 Garmin (国区 / 国际版) 运动健康 AI 教练网关",
      rightActionHtml: user
        ? `<a class="gc-btn gc-btn-primary gc-btn-sm" href="/portal">进入控制台</a>`
        : `<a class="gc-btn gc-btn-primary gc-btn-sm" href="/login">登录</a>`,
      bodyHtml: `
        <div class="gc-actions" style="margin-bottom:1rem">
          <span class="gc-pill gc-pill-blue"><span class="gc-pill-dot"></span>仅限受邀亲友使用</span>
          <span class="gc-pill gc-pill-neutral">ChatGPT · Dots · Gemini</span>
        </div>
        <p class="gc-muted">支持自助绑定 <strong>Garmin 中国区 (garmin.cn)</strong> 与 <strong>国际版 (garmin.com)</strong>，自动同步近 365 天运动与健康数据，并与 ChatGPT / ChatGPT Dots 实时事件推送及 Gemini 深度联动。</p>
        <div class="gc-info-panel">
          <div class="gc-info-row">
            <span class="gc-info-k">远程 MCP 接入端点</span>
            <div class="gc-copy-box" style="margin-top:.3rem">
              <code>${esc(mcpUrl)}</code>
              <button class="gc-btn gc-btn-outlined gc-btn-sm" type="button" data-copy-text="${esc(mcpUrl)}">${ICONS.copy}<span>复制</span></button>
            </div>
          </div>
          <div class="gc-info-row">
            <span class="gc-info-k">隐私与安全</span>
            <span class="gc-small">绝不保存 Garmin 明文密码 · 会话凭证经 AES-256-GCM 加密 · 严格按成员隔离数据</span>
          </div>
        </div>
        <a class="gc-btn gc-btn-primary gc-btn-block" href="${user ? "/portal" : "/login"}">
          ${user ? "进入我的控制台" : "账号登录"}
        </a>
        ${user?.role === "owner" ? `<a class="gc-btn gc-btn-outlined gc-btn-block" href="/admin" style="margin-top:.65rem">进入管理员后台</a>` : ""}
      `,
    });
  }

  // 2. Login / Logout
  if (pathname === "/login") {
    if (request.method === "GET") {
      const existing = await getSessionUser(env.DB, request);
      if (existing) return redirect("/portal");
      const err = url.searchParams.get("err");
      return renderAuthShell({
        title: "登录",
        heading: "登录 Garmin Connect MCP",
        subtitle: "受邀亲友请使用个人用户名或邮箱登录；管理员请使用 <code>owner</code>",
        bodyHtml: `
          ${err ? `<div class="gc-alert gc-alert-err">${esc(err)}</div>` : ""}
          <form method="POST" action="/login">
            <div class="gc-field">
              <label class="gc-label" for="username">用户名 / 邮箱</label>
              <input class="gc-input" id="username" name="username" type="text" autocomplete="username" placeholder="owner 或你的用户名/邮箱" required autofocus />
            </div>
            <div class="gc-field">
              <label class="gc-label" for="password">密码</label>
              <input class="gc-input" id="password" name="password" type="password" autocomplete="current-password" placeholder="输入登录密码" required />
            </div>
            <button class="gc-btn gc-btn-primary gc-btn-block" type="submit" data-loading-text="正在验证...">登录</button>
          </form>
          <p class="gc-small" style="margin-top:1.1rem;margin-bottom:0;text-align:center">
            ${ICONS.lock} 无公开注册入口，如需加入请联系管理员获取专属一次性邀请链接。
          </p>
        `,
      });
    }
    if (request.method === "POST") {
      const form = await request.formData();
      const username = String(form.get("username") ?? "");
      const password = String(form.get("password") ?? "");
      if (await registerLoginAttempt(env, request, username)) {
        return redirect(`/login?err=${encodeURIComponent("登录失败次数过多，请 15 分钟后重试")}`);
      }
      const user = await authenticateUser(env, username, password);
      if (!user) {
        return redirect(`/login?err=${encodeURIComponent("账号或密码不正确，请重试")}`);
      }
      await clearLoginFailures(env, request, username);
      const { cookieHeader } = await createWebSession(env.DB, user.user_id, isHttps);
      return redirect(user.role === "owner" ? "/admin" : "/portal", cookieHeader);
    }
  }

  if (pathname === "/logout" && request.method === "POST") {
    await deleteWebSession(env.DB, request);
    return redirect("/login", clearSessionCookie(isHttps));
  }

  // 3. Private Invite Onboarding (/invite/:token)
  const inviteMatch = /^\/invite\/([A-Za-z0-9_-]+)$/.exec(pathname);
  if (inviteMatch) {
    const rawToken = inviteMatch[1]!;
    const invite = await getValidInvite(env.DB, rawToken);
    if (!invite) {
      return renderAuthShell({
        title: "邀请链接无效",
        heading: "邀请链接无效或已过期",
        subtitle: "该一次性邀请链接可能已被使用、被管理员撤销或超过有效期。",
        bodyHtml: `
          <div class="gc-alert gc-alert-warn">请联系管理员重新为你生成一条新的专属邀请链接。</div>
          <a class="gc-btn gc-btn-outlined gc-btn-block" href="/login">返回登录页</a>
        `,
      });
    }

    if (request.method === "GET") {
      const err = url.searchParams.get("err");
      return renderAuthShell({
        title: "接受邀请",
        heading: "创建你的个人账号",
        subtitle: `受邀成员：<strong>${esc(invite.label)}</strong>${invite.note ? `（${esc(invite.note)}）` : ""}`,
        bodyHtml: `
          <div class="gc-alert gc-alert-info">
            此账号用于登录个人控制台与 OAuth 授权 ChatGPT / Gemini；下一步将在控制台自助绑定你的 Garmin 账号。
          </div>
          ${err ? `<div class="gc-alert gc-alert-err">${esc(err)}</div>` : ""}
          <form method="POST" action="/invite/${esc(rawToken)}">
            <div class="gc-field">
              <label class="gc-label" for="username">用户名或邮箱（仅限字母数字及 . _ @ -）</label>
              <input class="gc-input" id="username" name="username" type="text" autocomplete="username" required placeholder="例如 alice 或 alice@example.com" autofocus />
            </div>
            <div class="gc-field">
              <label class="gc-label" for="display_name">显示昵称</label>
              <input class="gc-input" id="display_name" name="display_name" type="text" value="${esc(invite.label)}" required />
            </div>
            <div class="gc-field">
              <label class="gc-label" for="password">设置登录密码（至少 8 位）</label>
              <input class="gc-input" id="password" name="password" type="password" autocomplete="new-password" minlength="8" placeholder="至少 8 位字符" required />
            </div>
            <div class="gc-field">
              <label class="gc-label" for="timezone">所在时区</label>
              <select class="gc-select" id="timezone" name="timezone">
                <option value="Asia/Shanghai" selected>Asia/Shanghai (北京时间 UTC+8)</option>
                <option value="Asia/Tokyo">Asia/Tokyo (UTC+9)</option>
                <option value="America/Los_Angeles">America/Los_Angeles</option>
                <option value="America/New_York">America/New_York</option>
                <option value="Europe/London">Europe/London</option>
              </select>
            </div>
            <button class="gc-btn gc-btn-primary gc-btn-block" type="submit" data-loading-text="正在创建账号...">创建账号并前往绑定 Garmin</button>
          </form>
        `,
      });
    }

    if (request.method === "POST") {
      const form = await request.formData();
      try {
        const user = await acceptInviteAndCreateUser(env.DB, rawToken, {
          username: String(form.get("username") ?? ""),
          displayName: String(form.get("display_name") ?? ""),
          password: String(form.get("password") ?? ""),
          timezone: String(form.get("timezone") ?? "Asia/Shanghai"),
        });
        const { cookieHeader } = await createWebSession(env.DB, user.user_id, isHttps);
        return redirect("/portal?msg=welcome", cookieHeader);
      } catch (err) {
        const msg = err instanceof Error ? err.message : "注册失败";
        return redirect(`/invite/${encodeURIComponent(rawToken)}?err=${encodeURIComponent(msg)}`);
      }
    }
  }

  // 4. Owner Admin Console (/admin*)
  if (pathname === "/admin" || pathname.startsWith("/admin/")) {
    const user = await getSessionUser(env.DB, request);
    if (!user) return redirect("/login");
    if (user.role !== "owner") {
      return new Response("Forbidden: owner only", { status: 403 });
    }

    if (pathname === "/admin/invites" && request.method === "POST") {
      const form = await request.formData();
      const label = String(form.get("label") ?? "").trim();
      const note = String(form.get("note") ?? "").trim();
      const ttlHours = Number(form.get("ttl_hours") ?? "168") || 168;
      if (!label) return redirect(`/admin?err=${encodeURIComponent("请填写亲友称呼/标签")}`);
      const inv = await createInviteLink(env.DB, user.user_id, label, note || null, ttlHours);
      const inviteUrl = `${url.origin}/invite/${inv.rawToken}`;
      return redirect(`/admin?new_invite=${encodeURIComponent(inviteUrl)}`);
    }

    if (pathname === "/admin/invites/revoke" && request.method === "POST") {
      const form = await request.formData();
      const tokenHash = String(form.get("token_hash") ?? "");
      if (tokenHash) await revokeInvite(env.DB, tokenHash);
      return redirect("/admin?msg=invite_revoked");
    }

    if (pathname === "/admin/users/toggle" && request.method === "POST") {
      const form = await request.formData();
      const targetUserId = String(form.get("user_id") ?? "");
      const nextStatus = String(form.get("next_status") ?? "");
      if (targetUserId && (nextStatus === "active" || nextStatus === "disabled")) {
        await setUserStatus(env.DB, targetUserId, nextStatus);
      }
      return redirect("/admin?msg=user_updated");
    }

    if (pathname === "/admin" && request.method === "GET") {
      const users = await listAllUsersWithStats(env.DB);
      const invites = await listInvites(env.DB);
      const newInvite = url.searchParams.get("new_invite");
      const err = url.searchParams.get("err");
      const msg = url.searchParams.get("msg");

      const msgMap: Record<string, string> = {
        invite_revoked: "邀请链接已撤销。",
        user_updated: "成员账号状态已更新。",
      };

      const linkedUsers = users.filter((u) => u.garmin_token_status === "ok").length;
      const totalActivities = users.reduce((sum, u) => sum + Number(u.activity_count || 0), 0);
      const totalSubs = users.reduce((sum, u) => sum + Number(u.active_subs || 0), 0);

      const usersRows = users
        .map((u) => {
          const isOwner = u.role === "owner";
          const initial = String(u.display_name || u.username || "U").slice(0, 1).toUpperCase();
          const toggleForm = isOwner
            ? `<span class="gc-pill gc-pill-blue">Owner</span>`
            : `<form method="POST" action="/admin/users/toggle" style="margin:0;display:inline">
                 <input type="hidden" name="user_id" value="${esc(u.user_id)}" />
                 <input type="hidden" name="next_status" value="${u.status === "active" ? "disabled" : "active"}" />
                 <button class="gc-btn ${u.status === "active" ? "gc-btn-outlined" : "gc-btn-primary"} gc-btn-sm" type="submit">${u.status === "active" ? "停用" : "启用"}</button>
               </form>`;
          return `<tr>
            <td>
              <div style="display:flex;align-items:center;gap:.65rem">
                <div class="gc-avatar" style="width:30px;height:30px;font-size:.78rem">${esc(initial)}</div>
                <div>
                  <div style="font-weight:700">${esc(u.display_name)}</div>
                  <div class="gc-small">${esc(u.username)}</div>
                </div>
              </div>
            </td>
            <td><span class="gc-pill gc-pill-neutral">${u.garmin_is_cn === 0 ? "国际版" : "中国区"}</span></td>
            <td>${renderTokenPill(typeof u.garmin_token_status === "string" ? u.garmin_token_status : null)}</td>
            <td style="font-variant-numeric:tabular-nums"><strong>${esc(u.activity_count)}</strong> 条 · ${esc(u.daily_count)} 天</td>
            <td style="font-variant-numeric:tabular-nums">${esc(u.active_subs)}</td>
            <td>${u.status === "active" ? '<span class="gc-pill gc-pill-ok">启用</span>' : '<span class="gc-pill gc-pill-err">已停用</span>'}</td>
            <td>${toggleForm}</td>
          </tr>`;
        })
        .join("");

      const inviteRows = invites
        .map((i) => {
          const state = i.used_at
            ? `<span class="gc-pill gc-pill-ok">已使用</span>`
            : new Date(i.expires_at).getTime() < Date.now()
              ? `<span class="gc-pill gc-pill-err">已过期</span>`
              : `<span class="gc-pill gc-pill-warn">待使用</span>`;
          const revokeBtn = !i.used_at
            ? `<form method="POST" action="/admin/invites/revoke" style="margin:0;display:inline">
                 <input type="hidden" name="token_hash" value="${esc(i.token_hash)}" />
                 <button class="gc-btn gc-btn-danger-outline gc-btn-sm" type="submit">撤销</button>
               </form>`
            : `<span class="gc-small">—</span>`;
          return `<tr>
            <td>
              <div style="font-weight:700">${esc(i.label)}</div>
              ${i.note ? `<div class="gc-small">${esc(i.note)}</div>` : ""}
            </td>
            <td><code>${esc(i.token_preview)}</code></td>
            <td>${state}</td>
            <td style="font-variant-numeric:tabular-nums">${esc(i.expires_at.slice(0, 16).replace("T", " "))} UTC</td>
            <td>${revokeBtn}</td>
          </tr>`;
        })
        .join("");

      return renderAppShell({
        title: "管理员后台",
        pageHeading: "亲友网关管理",
        activeNav: "admin",
        user,
        topbarActionsHtml: `<a class="gc-btn gc-btn-outlined gc-btn-sm" href="/portal">${ICONS.home}<span>我的控制台</span></a>`,
        bodyHtml: `
          ${
            newInvite
              ? `<div class="gc-alert gc-alert-ok">
                   <strong>专属一次性邀请链接已生成（仅完整展示一次，请直接复制发给亲友）：</strong>
                   <div class="gc-copy-box">
                     <code>${esc(newInvite)}</code>
                     <button class="gc-btn gc-btn-primary gc-btn-sm" type="button" data-copy-text="${esc(newInvite)}">${ICONS.copy}<span>复制链接</span></button>
                   </div>
                 </div>`
              : ""
          }
          ${err ? `<div class="gc-alert gc-alert-err">${esc(err)}</div>` : ""}
          ${msg ? `<div class="gc-alert gc-alert-info">${esc(msgMap[msg] || msg)}</div>` : ""}

          <div class="gc-section-head">
            <span class="gc-section-kicker">GATEWAY OVERVIEW · 网关运行概览</span>
          </div>
          <div class="gc-kpi-strip">
            <div class="gc-kpi-cell">
              <div class="gc-kpi-label">总接入成员</div>
              <div class="gc-kpi-value">${esc(users.length)}</div>
              <div class="gc-kpi-sub">仅限受邀亲友</div>
            </div>
            <div class="gc-kpi-cell">
              <div class="gc-kpi-label">Garmin 已连接</div>
              <div class="gc-kpi-value" style="color:var(--gc-green)">${esc(linkedUsers)}</div>
              <div class="gc-kpi-sub">AES-256-GCM 托管</div>
            </div>
            <div class="gc-kpi-cell">
              <div class="gc-kpi-label">累计同步运动</div>
              <div class="gc-kpi-value">${esc(totalActivities)}</div>
              <div class="gc-kpi-sub">跨成员隔离存储</div>
            </div>
            <div class="gc-kpi-cell">
              <div class="gc-kpi-label">活跃 Dot 订阅</div>
              <div class="gc-kpi-value" style="color:var(--gc-blue)">${esc(totalSubs)}</div>
              <div class="gc-kpi-sub">MCP Events 实时推送</div>
            </div>
          </div>

          <section class="gc-card">
            <div class="gc-card-head">
              <h2 class="gc-card-title">${ICONS.link}<span>生成亲友专属邀请链接</span></h2>
              <span class="gc-pill gc-pill-blue">一次性有效 · 默认 7 天</span>
            </div>
            <div class="gc-card-body">
              <p class="gc-muted">网关不开放公开注册。为每位家人或朋友生成一条专属链接，对方点开即可自助设定登录密码并绑定自己的 Garmin 账号。</p>
              <form method="POST" action="/admin/invites">
                <div class="gc-grid-3" style="margin-bottom:1rem">
                  <div class="gc-field" style="margin:0">
                    <label class="gc-label" for="label">亲友称呼 / 标签</label>
                    <input class="gc-input" id="label" name="label" type="text" placeholder="例如：小王 / 妈妈" required />
                  </div>
                  <div class="gc-field" style="margin:0">
                    <label class="gc-label" for="note">备注（可选）</label>
                    <input class="gc-input" id="note" name="note" type="text" placeholder="例如：网球搭子" />
                  </div>
                  <div class="gc-field" style="margin:0">
                    <label class="gc-label" for="ttl_hours">有效期（小时）</label>
                    <input class="gc-input" id="ttl_hours" name="ttl_hours" type="number" value="168" min="1" max="720" />
                  </div>
                </div>
                <button class="gc-btn gc-btn-primary" type="submit" data-loading-text="正在生成...">生成专属邀请链接</button>
              </form>
            </div>
          </section>

          <section id="members" class="gc-card">
            <div class="gc-card-head">
              <h2 class="gc-card-title">${ICONS.users}<span>已接入成员 (${users.length})</span></h2>
            </div>
            <div class="gc-table-wrap">
              <table class="gc-table">
                <thead>
                  <tr><th>成员</th><th>区域</th><th>Garmin 状态</th><th>已同步数据</th><th>Dot 订阅</th><th>账号状态</th><th>操作</th></tr>
                </thead>
                <tbody>${usersRows}</tbody>
              </table>
            </div>
          </section>

          <section class="gc-card">
            <div class="gc-card-head">
              <h2 class="gc-card-title">${ICONS.key}<span>邀请链接记录</span></h2>
            </div>
            <div class="gc-table-wrap">
              <table class="gc-table">
                <thead>
                  <tr><th>标签</th><th>凭证前缀</th><th>状态</th><th>过期时间</th><th>操作</th></tr>
                </thead>
                <tbody>${inviteRows || '<tr><td colspan="5" class="gc-small" style="text-align:center;padding:1.5rem">暂无邀请记录，在上方生成第一条邀请链接吧</td></tr>'}</tbody>
              </table>
            </div>
          </section>
        `,
      });
    }
  }

  // 5. Personal User Portal (/portal*)
  if (pathname === "/portal" || pathname.startsWith("/portal/")) {
    const user = await getSessionUser(env.DB, request);
    if (!user) return redirect("/login");

    // Step 1: Submit Garmin email + password
    if (pathname === "/portal/garmin/connect" && request.method === "POST") {
      const form = await request.formData();
      const email = String(form.get("garmin_email") ?? "").trim();
      const password = String(form.get("garmin_password") ?? "");
      const isCn = String(form.get("region") ?? "cn") !== "global";

      if (!email || !password) {
        return redirect(`/portal?err=${encodeURIComponent("请填写 Garmin 邮箱和密码")}`);
      }
      try {
        const res = await callSyncAuth(env, "/auth/start", { email, password, is_cn: isCn });
        if (res.status === "needs_mfa" && typeof res.mfa_session_id === "string") {
          await env.OAUTH_KV.put(
            `portal-mfa:${res.mfa_session_id}`,
            JSON.stringify({ userId: user.user_id, email, isCn }),
            { expirationTtl: 300 },
          );
          return renderAuthShell({
            title: "Garmin 双重验证",
            heading: "输入 Garmin 验证码 (MFA)",
            subtitle: "Garmin 已向你绑定的邮箱或手机发送一次性安全验证码，请在 5 分钟内完成验证。",
            rightActionHtml: `<a class="gc-btn gc-btn-ghost gc-btn-sm" href="/portal" style="color:#C5CBD4">返回控制台</a>`,
            bodyHtml: `
              <div class="gc-alert gc-alert-info">
                正在绑定：<strong>${esc(email)}</strong>（${isCn ? "Garmin 中国区 garmin.cn" : "Garmin 国际版 garmin.com"}）
              </div>
              <form method="POST" action="/portal/garmin/mfa">
                <input type="hidden" name="mfa_session_id" value="${esc(res.mfa_session_id)}" />
                <div class="gc-field">
                  <label class="gc-label" for="mfa_code">6 位一次性验证码</label>
                  <input class="gc-input" id="mfa_code" name="mfa_code" type="text" inputmode="numeric" autocomplete="one-time-code" autofocus required placeholder="例如 123456" style="font-size:1.25rem;letter-spacing:.25em;text-align:center;font-family:var(--gc-mono)" />
                </div>
                <button class="gc-btn gc-btn-primary gc-btn-block" type="submit" data-loading-text="正在校验验证码...">验证并完成绑定</button>
              </form>
            `,
          });
        }
        if (res.status === "ok" && typeof res.tokens_json === "string") {
          await saveUserGarminTokens(env, user.user_id, {
            isCn,
            garminEmail: email,
            rawTokensJson: res.tokens_json,
          });
          await enqueueSyncRequest(env.DB, user.user_id, "portal-bind", 365, "backfill");
          return redirect("/portal?msg=garmin_linked");
        }
        throw new Error("未知认证响应");
      } catch (err) {
        const msg = err instanceof Error ? err.message : "Garmin 绑定失败";
        return redirect(`/portal?err=${encodeURIComponent(msg)}`);
      }
    }

    // Step 2: Submit Garmin MFA verification code
    if (pathname === "/portal/garmin/mfa" && request.method === "POST") {
      const form = await request.formData();
      const mfaSessionId = String(form.get("mfa_session_id") ?? "");
      const mfaCode = String(form.get("mfa_code") ?? "").trim();
      const mfaContext = mfaSessionId
        ? await env.OAUTH_KV.get<{ userId: string; email: string; isCn: boolean }>(
            `portal-mfa:${mfaSessionId}`,
            "json",
          )
        : null;
      if (!mfaContext || mfaContext.userId !== user.user_id) {
        return redirect(`/portal?err=${encodeURIComponent("Garmin MFA 会话已过期或无效，请重新绑定")}`);
      }
      const { email, isCn } = mfaContext;

      try {
        const res = await callSyncAuth(env, "/auth/mfa", {
          mfa_session_id: mfaSessionId,
          mfa_code: mfaCode,
        });
        if (res.status === "ok" && typeof res.tokens_json === "string") {
          await env.OAUTH_KV.delete(`portal-mfa:${mfaSessionId}`);
          await saveUserGarminTokens(env, user.user_id, {
            isCn,
            garminEmail: email || null,
            rawTokensJson: res.tokens_json,
          });
          await enqueueSyncRequest(env.DB, user.user_id, "portal-bind-mfa", 365, "backfill");
          return redirect("/portal?msg=garmin_linked");
        }
        throw new Error("MFA 验证未返回有效 Token");
      } catch (err) {
        const msg = err instanceof Error ? err.message : "MFA 验证失败";
        return redirect(`/portal?err=${encodeURIComponent(msg)}`);
      }
    }

    if (pathname === "/portal/sync-now" && request.method === "POST") {
      await enqueueSyncRequest(env.DB, user.user_id, "portal-manual", 2, "incremental");
      return redirect("/portal?msg=sync_queued");
    }

    if (pathname === "/portal/backfill" && request.method === "POST") {
      await enqueueSyncRequest(env.DB, user.user_id, "portal-backfill", 365, "backfill");
      return redirect("/portal?msg=backfill_queued");
    }

    if (pathname === "/portal/pat" && request.method === "POST") {
      const pat = await rotateUserPat(env.DB, user.user_id);
      return redirect(`/portal?new_pat=${encodeURIComponent(pat.rawToken)}`);
    }

    if (pathname === "/portal/wipe" && request.method === "POST") {
      const form = await request.formData();
      if (String(form.get("confirm") ?? "").trim() !== "DELETE") {
        return redirect(`/portal?err=${encodeURIComponent("请输入 DELETE 确认删除操作")}`);
      }
      await wipeUserGarminData(env.DB, user.user_id);
      return redirect("/portal?msg=wiped");
    }

    if (pathname === "/portal" && request.method === "GET") {
      const [status, snapshot] = await Promise.all([
        getSyncStatus(env.DB, user.user_id),
        getPortalSnapshot(env.DB, user.user_id),
      ]);
      const dbStats = status.database as Record<string, unknown>;
      const latestReq = status.latest_sync_request as Record<string, unknown> | null;
      const err = url.searchParams.get("err");
      const msg = url.searchParams.get("msg");
      const newPat = url.searchParams.get("new_pat");
      const mcpUrl = env.MCP_RESOURCE || `${url.origin}/mcp`;

      const msgMap: Record<string, string> = {
        welcome: "账号已创建成功！请在下方绑定你的 Garmin 账号，绑定完成后系统会自动在后台回填你近 365 天的运动与健康数据。",
        garmin_linked: "Garmin 账号绑定成功！已自动排队后台回填近 365 天历史数据（约需 10–15 分钟，不会阻塞 AI 对话，刷新即可看到入库进度）。",
        sync_queued: "已提交即时增量同步请求，约 1 分钟内完成。",
        backfill_queued: "已提交 365 天历史回填任务，后台分批同步中。",
        wiped: "已解绑 Garmin 并彻底清除你的所有运动健康数据与教练记忆。",
      };

      const daily = snapshot.latestDaily;
      const activeEventSet = new Set(snapshot.activeEventNames);
      const promptPresets = buildDotAgentPromptPresets(user.timezone || env.TIMEZONE || "Asia/Shanghai");
      const defaultPromptPreset = promptPresets[0]!;
      const subscribedGuideCount = DOT_EVENT_GUIDE.filter((item) => activeEventSet.has(item.name)).length;
      const glanceHtml = daily
        ? `
          <div class="gc-section-head">
            <span class="gc-section-kicker">AT A GLANCE · 今日健康一览 (${esc(daily.date)})</span>
            ${daily.training_status_phrase ? `<span class="gc-pill gc-pill-blue">${esc(daily.training_status_phrase)}</span>` : ""}
          </div>
          <div class="gc-grid-4">
            <div class="gc-glance-card" style="--accent:var(--gc-purple)">
              <div class="gc-glance-top">
                <span class="gc-glance-label">${ICONS.moon}<span>睡眠评分</span></span>
                <span class="gc-small">${formatDuration(daily.sleep_seconds)}</span>
              </div>
              <div class="gc-glance-main">
                <div>
                  <div class="gc-metric-num">${daily.sleep_score ?? "—"}<span class="gc-metric-unit">/100</span></div>
                  <div class="gc-small" style="margin-top:.25rem">睡眠恢复</div>
                </div>
                ${renderGaugeRing(daily.sleep_score, 100, "#7E57C2", daily.sleep_score != null ? String(daily.sleep_score) : "—")}
              </div>
            </div>

            <div class="gc-glance-card" style="--accent:var(--gc-teal)">
              <div class="gc-glance-top">
                <span class="gc-glance-label">${ICONS.bolt}<span>身体电量</span></span>
                <span class="gc-small">高/低</span>
              </div>
              <div class="gc-glance-main">
                <div>
                  <div class="gc-metric-num">${daily.body_battery_high ?? "—"}<span class="gc-metric-unit">峰值</span></div>
                  <div class="gc-small" style="margin-top:.25rem">最低 ${daily.body_battery_low ?? "—"} · 压力 ${daily.stress_avg ?? "—"}</div>
                </div>
                ${renderGaugeRing(daily.body_battery_high, 100, "#00A59E", daily.body_battery_high != null ? String(daily.body_battery_high) : "—")}
              </div>
            </div>

            <div class="gc-glance-card" style="--accent:var(--gc-heart)">
              <div class="gc-glance-top">
                <span class="gc-glance-label"><span style="color:var(--gc-heart);display:inline-flex">${ICONS.heart}</span><span>静息心率 &amp; HRV</span></span>
              </div>
              <div class="gc-glance-main" style="align-items:flex-end">
                <div>
                  <div class="gc-metric-num">${daily.resting_hr ?? "—"}<span class="gc-metric-unit">bpm</span></div>
                  <div class="gc-small" style="margin-top:.35rem">
                    HRV <strong>${daily.hrv_last_night_ms != null ? `${Math.round(daily.hrv_last_night_ms)} ms` : "—"}</strong>
                  </div>
                </div>
                ${
                  daily.hrv_status
                    ? `<span class="gc-pill ${daily.hrv_status.toUpperCase() === "BALANCED" ? "gc-pill-ok" : "gc-pill-warn"}">${esc(daily.hrv_status)}</span>`
                    : ""
                }
              </div>
            </div>

            <div class="gc-glance-card" style="--accent:var(--gc-sky)">
              <div class="gc-glance-top">
                <span class="gc-glance-label">${ICONS.activity}<span>今日步数</span></span>
                <span class="gc-small">目标 ${daily.step_goal ? daily.step_goal.toLocaleString("en-US") : "—"}</span>
              </div>
              <div class="gc-glance-main">
                <div>
                  <div class="gc-metric-num">${daily.steps != null ? daily.steps.toLocaleString("en-US") : "—"}</div>
                  <div class="gc-small" style="margin-top:.25rem">${daily.training_readiness_score != null ? `训练准备度 ${daily.training_readiness_score}` : "日常活动"}</div>
                </div>
                ${renderGaugeRing(
                  daily.steps,
                  daily.step_goal || 10000,
                  "#11A9ED",
                  daily.steps != null && (daily.step_goal || 10000) > 0
                    ? `${Math.min(100, Math.round((daily.steps / (daily.step_goal || 10000)) * 100))}%`
                    : "—",
                )}
              </div>
            </div>
          </div>
        `
        : user.garmin_token_status !== "ok"
          ? `<div class="gc-alert gc-alert-info">
               <strong>尚未绑定 Garmin 账号</strong>：在下方「绑定 Garmin 账号」卡片中完成登录后，这里会自动展示你的睡眠、身体电量、静息心率、HRV、步数与近期运动记录。
             </div>`
          : "";

      const activitiesHtml =
        snapshot.recentActivities.length > 0
          ? `
            <section class="gc-card">
              <div class="gc-card-head">
                <h2 class="gc-card-title">${ICONS.activity}<span>最近运动记录</span></h2>
                <span class="gc-small">共已同步 ${esc(dbStats.activity_count ?? 0)} 条</span>
              </div>
              <div class="gc-activity-list">
                ${snapshot.recentActivities
                  .map(
                    (a) => `<div class="gc-activity-item">
                      <div class="gc-activity-left">
                        <div class="gc-sport-dot">${ICONS.activity}</div>
                        <div style="min-width:0">
                          <div class="gc-activity-name">${esc(a.activity_name || formatSportLabel(a.sport_type))}</div>
                          <div class="gc-activity-meta">${esc(formatSportLabel(a.sport_type))} · ${esc((a.start_time_local || a.start_time_utc).slice(0, 16).replace("T", " "))}</div>
                        </div>
                      </div>
                      <div class="gc-activity-stats">
                        ${a.distance_m && a.distance_m > 0 ? `<div class="gc-activity-stat"><div class="gc-activity-stat-v">${formatDistance(a.distance_m)}</div><div class="gc-activity-stat-k">距离</div></div>` : ""}
                        <div class="gc-activity-stat"><div class="gc-activity-stat-v">${formatDuration(a.duration_s)}</div><div class="gc-activity-stat-k">时长</div></div>
                        <div class="gc-activity-stat"><div class="gc-activity-stat-v">${a.avg_hr != null ? `${Math.round(a.avg_hr)} bpm` : "—"}</div><div class="gc-activity-stat-k">平均心率</div></div>
                        <div class="gc-activity-stat"><div class="gc-activity-stat-v">${a.calories != null ? `${Math.round(a.calories)} kcal` : "—"}</div><div class="gc-activity-stat-k">消耗</div></div>
                      </div>
                    </div>`,
                  )
                  .join("")}
              </div>
            </section>
          `
          : "";

      return renderAppShell({
        title: "个人控制台",
        pageHeading: `你好，${user.display_name}`,
        activeNav: "portal",
        user,
        topbarActionsHtml: `
          ${renderTokenPill(user.garmin_token_status)}
          <form method="POST" action="/portal/sync-now" style="margin:0">
            <button class="gc-btn gc-btn-primary gc-btn-sm" type="submit" data-loading-text="同步中...">${ICONS.sync}<span>立即同步</span></button>
          </form>
        `,
        bodyHtml: `
          ${msg ? `<div class="gc-alert gc-alert-ok">${esc(msgMap[msg] || msg)}</div>` : ""}
          ${err ? `<div class="gc-alert gc-alert-err">${esc(err)}</div>` : ""}
          ${
            newPat
              ? `<div class="gc-alert gc-alert-ok">
                   <strong>个人 PAT Token 已生成（仅展示一次，请立即保存）：</strong>
                   <div class="gc-copy-box">
                     <code>${esc(newPat)}</code>
                     <button class="gc-btn gc-btn-primary gc-btn-sm" type="button" data-copy-text="${esc(newPat)}">${ICONS.copy}<span>复制 Token</span></button>
                   </div>
                 </div>`
              : ""
          }
          ${user.garmin_last_error ? `<div class="gc-alert gc-alert-err"><strong>最近同步报错：</strong>${esc(user.garmin_last_error)}</div>` : ""}

          ${glanceHtml}

          <div class="gc-section-head">
            <span class="gc-section-kicker">SYNC &amp; MCP STATUS · 同步与数据概览</span>
            <div class="gc-actions">
              <form method="POST" action="/portal/backfill" style="margin:0">
                <button class="gc-btn gc-btn-outlined gc-btn-sm" type="submit" data-loading-text="排队中...">${ICONS.history}<span>补拉近 365 天历史</span></button>
              </form>
            </div>
          </div>

          <div class="gc-kpi-strip">
            <div class="gc-kpi-cell">
              <div class="gc-kpi-label">已同步运动</div>
              <div class="gc-kpi-value">${esc(dbStats.activity_count ?? 0)}<span class="gc-metric-unit">条</span></div>
              <div class="gc-kpi-sub">区域：${user.garmin_is_cn === 0 ? "garmin.com" : "garmin.cn"}</div>
            </div>
            <div class="gc-kpi-cell">
              <div class="gc-kpi-label">每日健康指标</div>
              <div class="gc-kpi-value">${esc(dbStats.daily_count ?? 0)}<span class="gc-metric-unit">天</span></div>
              <div class="gc-kpi-sub">最新：${esc(dbStats.latest_daily_date || "—")}</div>
            </div>
            <div class="gc-kpi-cell">
              <div class="gc-kpi-label">AI 教练记忆</div>
              <div class="gc-kpi-value">${esc(dbStats.active_coach_notes ?? 0)}<span class="gc-metric-unit">条</span></div>
              <div class="gc-kpi-sub">仅限本人隔离可见</div>
            </div>
            <div class="gc-kpi-cell">
              <div class="gc-kpi-label">活跃 Dot 订阅</div>
              <div class="gc-kpi-value" style="color:var(--gc-blue)">${esc(dbStats.active_event_subscriptions ?? 0)}<span class="gc-metric-unit">个</span></div>
              <div class="gc-kpi-sub">${latestReq ? `最近任务：${esc(latestReq.job_type)} (${esc(latestReq.status)})` : "实时推送就绪"}</div>
            </div>
          </div>

          ${activitiesHtml}

          <section id="garmin-link" class="gc-card">
            <div class="gc-card-head">
              <h2 class="gc-card-title">${ICONS.watch}<span>${user.garmin_token_status === "ok" ? "重新绑定 / 更换 Garmin 账号" : "绑定你的 Garmin 账号"}</span></h2>
              ${renderTokenPill(user.garmin_token_status)}
            </div>
            <div class="gc-card-body">
              <p class="gc-muted">密码仅用于瞬时向 Garmin SSO 换取登录会话，<strong>绝不存储明文密码</strong>；换取后的 Token 经 <strong>AES-256-GCM</strong> 加密后独立保存。绑定成功后系统会自动在后台回填近 365 天记录。</p>
              <form method="POST" action="/portal/garmin/connect">
                <div class="gc-grid-3" style="margin-bottom:1rem">
                  <div class="gc-field" style="margin:0">
                    <label class="gc-label" for="region">Garmin 账号区域</label>
                    <select class="gc-select" id="region" name="region">
                      <option value="cn" ${user.garmin_is_cn !== 0 ? "selected" : ""}>Garmin 中国区 (garmin.cn)</option>
                      <option value="global" ${user.garmin_is_cn === 0 ? "selected" : ""}>Garmin 国际版 (garmin.com)</option>
                    </select>
                  </div>
                  <div class="gc-field" style="margin:0">
                    <label class="gc-label" for="garmin_email">Garmin 账号邮箱</label>
                    <input class="gc-input" id="garmin_email" name="garmin_email" type="email" value="${esc(user.garmin_email || "")}" required placeholder="your@email.com" />
                  </div>
                  <div class="gc-field" style="margin:0">
                    <label class="gc-label" for="garmin_password">Garmin 密码</label>
                    <input class="gc-input" id="garmin_password" name="garmin_password" type="password" required placeholder="仅用于瞬时登录" />
                  </div>
                </div>
                <button class="gc-btn gc-btn-primary" type="submit" data-loading-text="正在连接 Garmin SSO...">登录并绑定 Garmin（支持两步验证 MFA）</button>
              </form>
            </div>
          </section>

          <section id="ai-connect" class="gc-card">
            <div class="gc-card-head">
              <h2 class="gc-card-title">${ICONS.sparkles}<span>接入 ChatGPT / ChatGPT Dots / Gemini</span></h2>
              <span class="gc-pill gc-pill-blue">MCP 2026-07-28</span>
            </div>
            <div class="gc-card-body">
              <div class="gc-grid-2">
                <div class="gc-info-panel" style="margin:0">
                  <div style="font-weight:700;margin-bottom:.5rem">1. ChatGPT &amp; ChatGPT Dots（推荐 OAuth 2.1）</div>
                  <div class="gc-steps">
                    <div class="gc-step">
                      <span class="gc-step-num">1</span>
                      <div class="gc-small" style="color:var(--gc-text-secondary)">在 ChatGPT 中新增自定义远程 MCP 连接器，填入下方端点 URL，认证方式选择 <strong>OAuth</strong>：</div>
                    </div>
                  </div>
                  <div class="gc-copy-box" style="margin:.65rem 0">
                    <code>${esc(mcpUrl)}</code>
                    <button class="gc-btn gc-btn-outlined gc-btn-sm" type="button" data-copy-text="${esc(mcpUrl)}">${ICONS.copy}<span>复制</span></button>
                  </div>
                  <div class="gc-steps">
                    <div class="gc-step">
                      <span class="gc-step-num">2</span>
                      <div class="gc-small" style="color:var(--gc-text-secondary)">跳转授权页后，使用你的网关账号 <code>${esc(user.username)}</code> 和密码批准即可开启数据读取与 Dot 新运动实时推送。</div>
                    </div>
                    <div class="gc-step">
                      <span class="gc-step-num">3</span>
                      <div class="gc-small" style="color:var(--gc-text-secondary)">授权完成后，复制下方 <a href="#dot-prompt">Dot / Agent 事件订阅 Prompt</a> 发送给你的 ChatGPT Dot，告诉它订阅哪些事件以及何时主动通知你。</div>
                    </div>
                  </div>
                </div>

                <div class="gc-info-panel" style="margin:0;display:flex;flex-direction:column;justify-content:space-between">
                  <div>
                    <div style="font-weight:700;margin-bottom:.5rem">2. Gemini / Antigravity / 本地 MCP 客户端</div>
                    <p class="gc-small" style="color:var(--gc-text-secondary);margin:0 0 .75rem">支持生成个人专属 Bearer PAT Token 用于静态 Header 鉴权（只访问你自己的数据）。</p>
                    <p class="gc-small" style="margin:0 0 .9rem">当前状态：${user.pat_prefix ? `<span class="gc-pill gc-pill-ok">已启用</span> <code>${esc(user.pat_prefix)}</code>` : `<span class="gc-pill gc-pill-neutral">未生成</span>`}</p>
                  </div>
                  <form method="POST" action="/portal/pat" style="margin:0">
                    <button class="gc-btn gc-btn-outlined" type="submit" data-loading-text="正在生成...">
                      ${ICONS.key}<span>${user.pat_prefix ? "重新生成个人 PAT（旧 Token 立即失效）" : "生成个人 PAT Token"}</span>
                    </button>
                  </form>
                </div>
              </div>
            </div>
          </section>

          <section id="dot-prompt" class="gc-card">
            <div class="gc-card-head">
              <h2 class="gc-card-title">${ICONS.bell}<span>Dot / Agent 事件订阅与提醒 Prompt</span></h2>
              <span class="gc-pill ${subscribedGuideCount > 0 ? "gc-pill-ok" : "gc-pill-blue"}">
                <span class="gc-pill-dot"></span>已订阅 ${subscribedGuideCount} / ${DOT_EVENT_GUIDE.length} 类事件
              </span>
            </div>
            <div class="gc-card-body">
              <p class="gc-muted">将下方 Prompt 直接复制发给 <strong>ChatGPT Dots</strong> 或其他支持 MCP Events 的 Agent（填入指令或首条对话），它会自动订阅对应事件，并按规则在运动结束、早间就绪或出现过载预警时主动通知你。</p>

              <div class="gc-grid-3">
                ${DOT_EVENT_GUIDE.map((item) => {
                  const subscribed = activeEventSet.has(item.name);
                  return `<div class="gc-event-card">
                    <div class="gc-event-card-top">
                      <span class="gc-event-card-title">${esc(item.title)}</span>
                      <span class="gc-pill ${subscribed ? "gc-pill-ok" : "gc-pill-neutral"}">${subscribed ? "已订阅" : "未订阅"}</span>
                    </div>
                    <div><code>${esc(item.name)}</code></div>
                    <div class="gc-small" style="color:var(--gc-text-secondary)"><strong>触发：</strong>${esc(item.when)}</div>
                    <div class="gc-small" style="color:var(--gc-text-secondary)"><strong>通知：</strong>${esc(item.whatToNotify)}</div>
                    <div class="gc-small">${esc(item.filters)}</div>
                  </div>`;
                }).join("")}
              </div>

              <div class="gc-prompt-toolbar">
                <div class="gc-seg-group" role="group" aria-label="选择 Prompt 场景模板">
                  ${promptPresets
                    .map(
                      (preset, idx) => `<button
                        class="gc-seg-btn ${idx === 0 ? "active" : ""}"
                        type="button"
                        data-prompt-preset="${esc(preset.id)}"
                        aria-pressed="${idx === 0 ? "true" : "false"}"
                      >${esc(preset.label)}</button>`,
                    )
                    .join("")}
                </div>
                <button class="gc-btn gc-btn-primary gc-btn-sm" type="button" data-copy-target="dot-agent-prompt">
                  ${ICONS.copy}<span>复制 Prompt</span>
                </button>
              </div>

              <p id="dot-prompt-summary" class="gc-small" style="margin:0 0 .6rem">${esc(defaultPromptPreset.summary)}</p>
              <textarea
                id="dot-agent-prompt"
                class="gc-prompt-textarea"
                rows="18"
                aria-label="可供复制给 ChatGPT Dots 或 Agent 的事件订阅与提醒 Prompt"
              >${esc(defaultPromptPreset.prompt)}</textarea>
              <p class="gc-small" style="margin:.55rem 0 0">提示：复制前可直接在框内微调你的免打扰时段、关注运动类型（如仅跑步/网球）或当前比赛目标。</p>
              <script id="dot-prompt-presets" type="application/json">${serializeJsonForHtmlScript(promptPresets)}</script>
            </div>
          </section>

          <section id="privacy" class="gc-card gc-card-danger">
            <div class="gc-card-head">
              <h2 class="gc-card-title" style="color:var(--gc-red)">${ICONS.shield}<span>数据隐私与彻底清除</span></h2>
            </div>
            <div class="gc-card-body">
              <p class="gc-muted">可随时解绑 Garmin 并从数据库中彻底删除你在本网关内的全部运动记录、每日健康指标、体脂、装备、AI 教练记忆及 Dot 订阅（不可恢复）。</p>
              <form method="POST" action="/portal/wipe">
                <div class="gc-actions" style="align-items:flex-end">
                  <div class="gc-field" style="margin:0;min-width:220px;flex:0 1 280px">
                    <label class="gc-label" for="confirm">输入 <code>DELETE</code> 以确认操作</label>
                    <input class="gc-input" id="confirm" name="confirm" type="text" placeholder="DELETE" required />
                  </div>
                  <button class="gc-btn gc-btn-danger" type="submit">解绑并彻底删除我的所有数据</button>
                </div>
              </form>
            </div>
          </section>
        `,
      });
    }
  }

  return null;
}
