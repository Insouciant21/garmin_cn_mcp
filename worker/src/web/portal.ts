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
  AGENT_EVENT_GUIDE,
  buildAgentPromptPresets,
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
  const labels: Record<string, string> = {
    auth_expired: "登录过期 · 需重绑",
    error: "同步异常",
    rate_limited: "限流退避中",
  };
  const label = labels[status] ?? status;
  const cls = status === "rate_limited" ? "gc-pill-warn" : "gc-pill-err";
  return `<span class="gc-pill ${cls}"><span class="gc-pill-dot"></span>${esc(label)}</span>`;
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
      rightActionHtml: user
        ? `<a class="gc-btn gc-btn-primary gc-btn-sm" href="/portal">控制台</a>`
        : `<a class="gc-btn gc-btn-primary gc-btn-sm" href="/login">登录</a>`,
      bodyHtml: `
        <div class="gc-info-panel">
          <div class="gc-info-row">
            <span class="gc-info-k">MCP 端点</span>
            <div class="gc-copy-box" style="margin-top:.3rem">
              <code>${esc(mcpUrl)}</code>
              <button class="gc-btn gc-btn-outlined gc-btn-sm" type="button" data-copy-text="${esc(mcpUrl)}">${ICONS.copy}<span>复制</span></button>
            </div>
          </div>
        </div>
        <a class="gc-btn gc-btn-primary gc-btn-block" href="${user ? "/portal" : "/login"}">
          ${user ? "进入控制台" : "登录"}
        </a>
        ${user?.role === "owner" ? `<a class="gc-btn gc-btn-outlined gc-btn-block" href="/admin" style="margin-top:.65rem">管理员后台</a>` : ""}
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
        heading: "登录",
        bodyHtml: `
          ${err ? `<div class="gc-alert gc-alert-err">${esc(err)}</div>` : ""}
          <form method="POST" action="/login">
            <div class="gc-field">
              <label class="gc-label" for="username">用户名 / 邮箱</label>
              <input class="gc-input" id="username" name="username" type="text" autocomplete="username" placeholder="用户名或邮箱" required autofocus />
            </div>
            <div class="gc-field">
              <label class="gc-label" for="password">密码</label>
              <input class="gc-input" id="password" name="password" type="password" autocomplete="current-password" placeholder="密码" required />
            </div>
            <button class="gc-btn gc-btn-primary gc-btn-block" type="submit" data-loading-text="登录中...">登录</button>
          </form>
          <p class="gc-small" style="margin-top:1rem;margin-bottom:0;text-align:center">
            ${ICONS.lock} 仅限受邀注册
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
        bodyHtml: `
          <div class="gc-alert gc-alert-warn">请联系管理员重新生成邀请链接。</div>
          <a class="gc-btn gc-btn-outlined gc-btn-block" href="/login">返回登录</a>
        `,
      });
    }

    if (request.method === "GET") {
      const err = url.searchParams.get("err");
      return renderAuthShell({
        title: "接受邀请",
        heading: "创建账号",
        subtitle: `受邀成员：<strong>${esc(invite.label)}</strong>${invite.note ? `（${esc(invite.note)}）` : ""}`,
        bodyHtml: `
          ${err ? `<div class="gc-alert gc-alert-err">${esc(err)}</div>` : ""}
          <form method="POST" action="/invite/${esc(rawToken)}">
            <div class="gc-field">
              <label class="gc-label" for="username">用户名 / 邮箱</label>
              <input class="gc-input" id="username" name="username" type="text" autocomplete="username" required placeholder="alice 或 alice@example.com" autofocus />
            </div>
            <div class="gc-field">
              <label class="gc-label" for="display_name">昵称</label>
              <input class="gc-input" id="display_name" name="display_name" type="text" value="${esc(invite.label)}" required />
            </div>
            <div class="gc-field">
              <label class="gc-label" for="password">密码（至少 8 位）</label>
              <input class="gc-input" id="password" name="password" type="password" autocomplete="new-password" minlength="8" placeholder="至少 8 位" required />
            </div>
            <div class="gc-field">
              <label class="gc-label" for="timezone">时区</label>
              <select class="gc-select" id="timezone" name="timezone">
                <option value="Asia/Shanghai" selected>Asia/Shanghai (UTC+8)</option>
                <option value="Asia/Tokyo">Asia/Tokyo (UTC+9)</option>
                <option value="America/Los_Angeles">America/Los_Angeles</option>
                <option value="America/New_York">America/New_York</option>
                <option value="Europe/London">Europe/London</option>
              </select>
            </div>
            <button class="gc-btn gc-btn-primary gc-btn-block" type="submit" data-loading-text="创建中...">创建账号</button>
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
        pageHeading: "网关管理",
        activeNav: "admin",
        user,
        topbarActionsHtml: `<a class="gc-btn gc-btn-outlined gc-btn-sm" href="/portal">${ICONS.home}<span>我的控制台</span></a>`,
        bodyHtml: `
          ${
            newInvite
              ? `<div class="gc-alert gc-alert-ok">
                   <strong>邀请链接（仅展示一次）：</strong>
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
            <span class="gc-section-kicker">运行概览</span>
          </div>
          <div class="gc-kpi-strip">
            <div class="gc-kpi-cell">
              <div class="gc-kpi-label">成员数</div>
              <div class="gc-kpi-value">${esc(users.length)}</div>
            </div>
            <div class="gc-kpi-cell">
              <div class="gc-kpi-label">Garmin 已连接</div>
              <div class="gc-kpi-value" style="color:var(--gc-green)">${esc(linkedUsers)}</div>
            </div>
            <div class="gc-kpi-cell">
              <div class="gc-kpi-label">累计同步运动</div>
              <div class="gc-kpi-value">${esc(totalActivities)}</div>
            </div>
            <div class="gc-kpi-cell">
              <div class="gc-kpi-label">活跃事件订阅</div>
              <div class="gc-kpi-value" style="color:var(--gc-blue)">${esc(totalSubs)}</div>
            </div>
          </div>

          <section class="gc-card">
            <div class="gc-card-head">
              <h2 class="gc-card-title">${ICONS.link}<span>生成邀请链接</span></h2>
              <span class="gc-pill gc-pill-blue">一次性有效</span>
            </div>
            <div class="gc-card-body">
              <form method="POST" action="/admin/invites">
                <div class="gc-grid-3" style="margin-bottom:1rem">
                  <div class="gc-field" style="margin:0">
                    <label class="gc-label" for="label">称呼 / 标签</label>
                    <input class="gc-input" id="label" name="label" type="text" placeholder="例如：小王" required />
                  </div>
                  <div class="gc-field" style="margin:0">
                    <label class="gc-label" for="note">备注（可选）</label>
                    <input class="gc-input" id="note" name="note" type="text" placeholder="可选" />
                  </div>
                  <div class="gc-field" style="margin:0">
                    <label class="gc-label" for="ttl_hours">有效期（小时）</label>
                    <input class="gc-input" id="ttl_hours" name="ttl_hours" type="number" value="168" min="1" max="720" />
                  </div>
                </div>
                <button class="gc-btn gc-btn-primary" type="submit" data-loading-text="生成中...">生成邀请链接</button>
              </form>
            </div>
          </section>

          <section id="members" class="gc-card">
            <div class="gc-card-head">
              <h2 class="gc-card-title">${ICONS.users}<span>成员 (${users.length})</span></h2>
            </div>
            <div class="gc-table-wrap">
              <table class="gc-table">
                <thead>
                  <tr><th>成员</th><th>区域</th><th>Garmin 状态</th><th>已同步数据</th><th>事件订阅</th><th>状态</th><th>操作</th></tr>
                </thead>
                <tbody>${usersRows}</tbody>
              </table>
            </div>
          </section>

          <section class="gc-card">
            <div class="gc-card-head">
              <h2 class="gc-card-title">${ICONS.key}<span>邀请记录</span></h2>
            </div>
            <div class="gc-table-wrap">
              <table class="gc-table">
                <thead>
                  <tr><th>标签</th><th>前缀</th><th>状态</th><th>过期时间</th><th>操作</th></tr>
                </thead>
                <tbody>${inviteRows || '<tr><td colspan="5" class="gc-small" style="text-align:center;padding:1.5rem">暂无邀请记录</td></tr>'}</tbody>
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
            title: "Garmin 验证",
            heading: "输入验证码 (MFA)",
            subtitle: "请输入 Garmin 发送的 6 位验证码（5 分钟内有效）。",
            rightActionHtml: `<a class="gc-btn gc-btn-ghost gc-btn-sm" href="/portal" style="color:#C5CBD4">返回控制台</a>`,
            bodyHtml: `
              <div class="gc-alert gc-alert-info">
                <strong>${esc(email)}</strong>（${isCn ? "garmin.cn" : "garmin.com"}）
              </div>
              <form method="POST" action="/portal/garmin/mfa">
                <input type="hidden" name="mfa_session_id" value="${esc(res.mfa_session_id)}" />
                <div class="gc-field">
                  <label class="gc-label" for="mfa_code">6 位验证码</label>
                  <input class="gc-input" id="mfa_code" name="mfa_code" type="text" inputmode="numeric" autocomplete="one-time-code" autofocus required placeholder="123456" style="font-size:1.25rem;letter-spacing:.25em;text-align:center;font-family:var(--gc-mono)" />
                </div>
                <button class="gc-btn gc-btn-primary gc-btn-block" type="submit" data-loading-text="验证中...">验证并绑定</button>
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
        welcome: "账号已创建，请在下方绑定 Garmin。",
        garmin_linked: "Garmin 已绑定，正在后台回填近 365 天数据。",
        sync_queued: "已加入同步队列。",
        backfill_queued: "已加入 365 天回填队列。",
        wiped: "已解绑并清除全部数据。",
      };

      const daily = snapshot.latestDaily;
      const activeEventSet = new Set(snapshot.activeEventNames);
      const promptPresets = buildAgentPromptPresets(user.timezone || env.TIMEZONE || "Asia/Shanghai");
      const defaultPromptPreset = promptPresets[0]!;
      const subscribedGuideCount = AGENT_EVENT_GUIDE.filter((item) => activeEventSet.has(item.name)).length;
      const glanceHtml = daily
        ? `
          <div class="gc-section-head">
            <span class="gc-section-kicker">今日健康 · ${esc(daily.date)}</span>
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
                </div>
                ${renderGaugeRing(daily.sleep_score, 100, "#7E57C2", daily.sleep_score != null ? String(daily.sleep_score) : "—")}
              </div>
            </div>

            <div class="gc-glance-card" style="--accent:var(--gc-teal)">
              <div class="gc-glance-top">
                <span class="gc-glance-label">${ICONS.bolt}<span>身体电量</span></span>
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
                  ${daily.training_readiness_score != null ? `<div class="gc-small" style="margin-top:.25rem">准备度 ${daily.training_readiness_score}</div>` : ""}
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
          ? `<div class="gc-alert gc-alert-info">尚未绑定 Garmin，请在下方完成绑定。</div>`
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
                   <strong>PAT Token（仅展示一次）：</strong>
                   <div class="gc-copy-box">
                     <code>${esc(newPat)}</code>
                     <button class="gc-btn gc-btn-primary gc-btn-sm" type="button" data-copy-text="${esc(newPat)}">${ICONS.copy}<span>复制</span></button>
                   </div>
                 </div>`
              : ""
          }
          ${
            user.garmin_token_status === "auth_expired"
              ? `<div class="gc-alert gc-alert-err"><strong>Garmin 登录已过期</strong>，数据同步已暂停。<a href="/portal#garmin-link">重新登录绑定 →</a></div>`
              : user.garmin_token_status !== "ok" && user.garmin_token_status !== "unlinked"
                ? `<div class="gc-alert gc-alert-err"><strong>同步状态异常（${esc(user.garmin_token_status)}）</strong>，系统会自动重试；持续未恢复请检查下方报错。</div>`
                : ""
          }
          ${user.garmin_last_error ? `<div class="gc-alert gc-alert-err"><strong>最近同步报错：</strong>${esc(user.garmin_last_error)}</div>` : ""}

          ${glanceHtml}

          <div class="gc-section-head">
            <span class="gc-section-kicker">同步概览</span>
            <div class="gc-actions">
              <form method="POST" action="/portal/backfill" style="margin:0">
                <button class="gc-btn gc-btn-outlined gc-btn-sm" type="submit" data-loading-text="排队中...">${ICONS.history}<span>回填 365 天</span></button>
              </form>
            </div>
          </div>

          <div class="gc-kpi-strip">
            <div class="gc-kpi-cell">
              <div class="gc-kpi-label">已同步运动</div>
              <div class="gc-kpi-value">${esc(dbStats.activity_count ?? 0)}<span class="gc-metric-unit">条</span></div>
              <div class="gc-kpi-sub">${user.garmin_is_cn === 0 ? "garmin.com" : "garmin.cn"}</div>
            </div>
            <div class="gc-kpi-cell">
              <div class="gc-kpi-label">每日健康指标</div>
              <div class="gc-kpi-value">${esc(dbStats.daily_count ?? 0)}<span class="gc-metric-unit">天</span></div>
              <div class="gc-kpi-sub">最新 ${esc(dbStats.latest_daily_date || "—")}</div>
            </div>
            <div class="gc-kpi-cell">
              <div class="gc-kpi-label">AI 教练记忆</div>
              <div class="gc-kpi-value">${esc(dbStats.active_coach_notes ?? 0)}<span class="gc-metric-unit">条</span></div>
            </div>
            <div class="gc-kpi-cell">
              <div class="gc-kpi-label">活跃事件订阅</div>
              <div class="gc-kpi-value" style="color:var(--gc-blue)">${esc(dbStats.active_event_subscriptions ?? 0)}<span class="gc-metric-unit">个</span></div>
              ${latestReq ? `<div class="gc-kpi-sub">${esc(latestReq.job_type)} · ${esc(latestReq.status)}</div>` : ""}
            </div>
          </div>

          ${activitiesHtml}

          <section id="garmin-link" class="gc-card">
            <div class="gc-card-head">
              <h2 class="gc-card-title">${ICONS.watch}<span>${user.garmin_token_status === "ok" ? "重新绑定 Garmin" : user.garmin_token_status === "unlinked" ? "绑定 Garmin" : "重新登录绑定 Garmin"}</span></h2>
              ${renderTokenPill(user.garmin_token_status)}
            </div>
            <div class="gc-card-body">
              <p class="gc-small" style="margin:0 0 .9rem">仅用于换取登录 Token，不保存密码。</p>
              <form method="POST" action="/portal/garmin/connect">
                <div class="gc-grid-3" style="margin-bottom:1rem">
                  <div class="gc-field" style="margin:0">
                    <label class="gc-label" for="region">区域</label>
                    <select class="gc-select" id="region" name="region">
                      <option value="cn" ${user.garmin_is_cn !== 0 ? "selected" : ""}>中国区 (garmin.cn)</option>
                      <option value="global" ${user.garmin_is_cn === 0 ? "selected" : ""}>国际版 (garmin.com)</option>
                    </select>
                  </div>
                  <div class="gc-field" style="margin:0">
                    <label class="gc-label" for="garmin_email">Garmin 邮箱</label>
                    <input class="gc-input" id="garmin_email" name="garmin_email" type="email" value="${esc(user.garmin_email || "")}" required placeholder="your@email.com" />
                  </div>
                  <div class="gc-field" style="margin:0">
                    <label class="gc-label" for="garmin_password">Garmin 密码</label>
                    <input class="gc-input" id="garmin_password" name="garmin_password" type="password" required placeholder="密码" />
                  </div>
                </div>
                <button class="gc-btn gc-btn-primary" type="submit" data-loading-text="连接中...">绑定 Garmin</button>
              </form>
            </div>
          </section>

          <section id="ai-connect" class="gc-card">
            <div class="gc-card-head">
              <h2 class="gc-card-title">${ICONS.sparkles}<span>接入 AI / MCP</span></h2>
              <span class="gc-pill gc-pill-blue">MCP 2026-07-28</span>
            </div>
            <div class="gc-card-body">
              <div class="gc-grid-2">
                <div class="gc-info-panel" style="margin:0">
                  <div style="font-weight:700;margin-bottom:.4rem">OAuth 2.1</div>
                  <div class="gc-copy-box" style="margin:.45rem 0 .65rem">
                    <code>${esc(mcpUrl)}</code>
                    <button class="gc-btn gc-btn-outlined gc-btn-sm" type="button" data-copy-text="${esc(mcpUrl)}">${ICONS.copy}<span>复制</span></button>
                  </div>
                  <div class="gc-small" style="color:var(--gc-text-secondary)">连接器认证选 <strong>OAuth</strong>，用账号 <code>${esc(user.username)}</code> 授权；随后复制下方 <a href="#agent-prompt">Agent Prompt</a>。</div>
                </div>

                <div class="gc-info-panel" style="margin:0;display:flex;flex-direction:column;justify-content:space-between;gap:.75rem">
                  <div>
                    <div style="font-weight:700;margin-bottom:.4rem">Bearer PAT</div>
                    <p class="gc-small" style="margin:0">状态：${user.pat_prefix ? `<span class="gc-pill gc-pill-ok">已启用</span> <code>${esc(user.pat_prefix)}</code>` : `<span class="gc-pill gc-pill-neutral">未生成</span>`}</p>
                  </div>
                  <form method="POST" action="/portal/pat" style="margin:0">
                    <button class="gc-btn gc-btn-outlined" type="submit" data-loading-text="生成中...">
                      ${ICONS.key}<span>${user.pat_prefix ? "重置 PAT" : "生成 PAT"}</span>
                    </button>
                  </form>
                </div>
              </div>
            </div>
          </section>

          <section id="agent-prompt" class="gc-card">
            <div class="gc-card-head">
              <h2 class="gc-card-title">${ICONS.bell}<span>Agent 事件订阅 Prompt</span></h2>
              <span class="gc-pill ${subscribedGuideCount > 0 ? "gc-pill-ok" : "gc-pill-blue"}">
                <span class="gc-pill-dot"></span>已订阅 ${subscribedGuideCount} / ${AGENT_EVENT_GUIDE.length} 类事件
              </span>
            </div>
            <div class="gc-card-body">
              <div class="gc-grid-4">
                ${AGENT_EVENT_GUIDE.map((item) => {
                  const subscribed = activeEventSet.has(item.name);
                  return `<div class="gc-event-card">
                    <div class="gc-event-card-top">
                      <span class="gc-event-card-title">${esc(item.title)}</span>
                      <span class="gc-pill ${subscribed ? "gc-pill-ok" : "gc-pill-neutral"}">${subscribed ? "已订阅" : "未订阅"}</span>
                    </div>
                    <div><code>${esc(item.name)}</code></div>
                  </div>`;
                }).join("")}
              </div>

              <div class="gc-prompt-toolbar">
                <div class="gc-seg-group" role="group" aria-label="选择 Prompt 模板">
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
                <button class="gc-btn gc-btn-primary gc-btn-sm" type="button" data-copy-target="agent-event-prompt">
                  ${ICONS.copy}<span>复制 Prompt</span>
                </button>
              </div>

              <textarea
                id="agent-event-prompt"
                class="gc-prompt-textarea"
                rows="18"
                aria-label="Agent 事件订阅 Prompt"
              >${esc(defaultPromptPreset.prompt)}</textarea>
              <script id="agent-prompt-presets" type="application/json">${serializeJsonForHtmlScript(promptPresets)}</script>
            </div>
          </section>

          <section id="privacy" class="gc-card gc-card-danger">
            <div class="gc-card-head">
              <h2 class="gc-card-title" style="color:var(--gc-red)">${ICONS.shield}<span>清除数据</span></h2>
            </div>
            <div class="gc-card-body">
              <p class="gc-muted">解绑 Garmin 并永久删除全部同步数据与订阅（不可恢复）。</p>
              <form method="POST" action="/portal/wipe">
                <div class="gc-actions" style="align-items:flex-end">
                  <div class="gc-field" style="margin:0;min-width:220px;flex:0 1 280px">
                    <label class="gc-label" for="confirm">输入 <code>DELETE</code> 确认</label>
                    <input class="gc-input" id="confirm" name="confirm" type="text" placeholder="DELETE" required />
                  </div>
                  <button class="gc-btn gc-btn-danger" type="submit">彻底删除数据</button>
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
