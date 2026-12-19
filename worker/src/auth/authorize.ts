import {
  AuthorizationError,
  type ConsentDescription,
} from "@cloudflare/workers-oauth-provider";
import { isSameOriginPost } from "../web/security";
import { authenticateUser, getSessionUser } from "../users";
import { clearLoginFailures, registerLoginAttempt } from "./login-rate-limit";
import type { AuthProps, Env, UserRow } from "../types";
import { esc, ICONS, renderAuthShell } from "../web/theme";

function renderConsentResponse(
  desc: ConsentDescription,
  handle: string,
  sessionUser: UserRow | null,
  extraHeaders?: HeadersInit,
  errorMessage?: string,
  status = 200,
): Response {
  const scopes = desc.scope.length > 0 ? desc.scope : ["mcp:read", "mcp:write", "events"];
  const scopesHtml = scopes
    .map((s) => `<span class="gc-pill gc-pill-neutral" style="font-family:var(--gc-mono)">${esc(s)}</span>`)
    .join(" ");

  const domainBadge = desc.clientDomain
    ? `<span class="gc-pill gc-pill-ok"><span class="gc-pill-dot"></span>Verified · ${esc(desc.clientDomain)}</span>`
    : `<span class="gc-pill gc-pill-neutral">Dynamic OAuth Client</span>`;

  const loopbackWarning = desc.redirectIsLoopback
    ? `<div class="gc-alert gc-alert-warn">回调目标指向本机地址 (<code>${esc(desc.redirectHost)}</code>)，请确认该请求由你本人发起。</div>`
    : "";

  const errorBanner = errorMessage
    ? `<div class="gc-alert gc-alert-err">${esc(errorMessage)}</div>`
    : "";

  const authInputs = sessionUser
    ? `<div class="gc-alert gc-alert-ok" style="display:flex;align-items:center;gap:.55rem">
         ${ICONS.check}
         <div>当前已登录：<strong>${esc(sessionUser.display_name)}</strong> (<code>${esc(sessionUser.username)}</code>)</div>
         <input type="hidden" name="use_session" value="1" />
       </div>`
    : `<div class="gc-field">
         <label class="gc-label" for="username">网关账号（亲友填用户名/邮箱，管理员填 <code>owner</code>）</label>
         <input class="gc-input" id="username" name="username" type="text" autocomplete="username" placeholder="owner 或你的用户名/邮箱" required />
       </div>
       <div class="gc-field">
         <label class="gc-label" for="password">登录密码</label>
         <input class="gc-input" id="password" name="password" type="password" autocomplete="current-password" placeholder="输入登录密码" required />
       </div>`;

  const resp = renderAuthShell({
    title: "授权访问",
    heading: "授权访问 Garmin 数据",
    subtitle: "仅授权此 AI 客户端读取与管理<strong>你本人</strong>的运动健康数据与 AI 教练记忆",
    status,
    rightActionHtml: `<a class="gc-btn gc-btn-ghost gc-btn-sm" href="/portal" target="_blank" style="color:#C5CBD4">个人控制台</a>`,
    bodyHtml: `
      ${errorBanner}
      ${loopbackWarning}
      <div class="gc-info-panel">
        <div class="gc-info-row">
          <span class="gc-info-k">请求接入的客户端</span>
          <div style="display:flex;align-items:center;justify-content:space-between;gap:.5rem;flex-wrap:wrap;margin-top:.15rem">
            <strong style="font-size:1rem">${esc(desc.clientName)}</strong>
            ${domainBadge}
          </div>
        </div>
        <div class="gc-info-row">
          <span class="gc-info-k">回调域名</span>
          <div><code>${esc(desc.redirectHost)}</code></div>
        </div>
        <div class="gc-info-row">
          <span class="gc-info-k">申请权限范围</span>
          <div class="gc-actions" style="margin-top:.2rem">${scopesHtml}</div>
        </div>
      </div>

      <form method="POST" action="/authorize">
        <input type="hidden" name="handle" value="${esc(handle)}" />
        ${authInputs}
        <div class="gc-actions" style="margin-top:1.1rem">
          <button class="gc-btn gc-btn-outlined" style="flex:1" type="submit" name="decision" value="deny" formnovalidate>拒绝</button>
          <button class="gc-btn gc-btn-primary" style="flex:1.4" type="submit" name="decision" value="approve">批准授权</button>
        </div>
      </form>
      <p class="gc-small" style="margin:1.05rem 0 0;text-align:center">
        还没绑定 Garmin 账号？先前往 <a href="/portal" target="_blank">个人控制台</a> 完成绑定。
      </p>
    `,
  });

  if (extraHeaders) {
    const merged = new Headers(extraHeaders);
    merged.set("Content-Type", "text/html; charset=utf-8");
    merged.set("Cache-Control", "no-store");
    return new Response(resp.body, { status, headers: merged });
  }
  return resp;
}

export async function handleAuthorizeRequest(request: Request, env: Env): Promise<Response> {
  if (!env.OWNER_PASSWORD) {
    return new Response("Server misconfigured: OWNER_PASSWORD secret is not set.", { status: 500 });
  }
  if (request.method === "POST" && !isSameOriginPost(request)) {
    return new Response("Cross-origin form submission rejected", { status: 403 });
  }

  if (request.method === "GET") {
    try {
      const authRequest = await env.OAUTH_PROVIDER.parseAuthRequest(request);
      const desc = await env.OAUTH_PROVIDER.describeConsent(authRequest);
      const tx = await env.OAUTH_PROVIDER.beginConsent(authRequest);
      const sessionUser = await getSessionUser(env.DB, request);
      return renderConsentResponse(desc, tx.handle, sessionUser, tx.headers);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Invalid authorization request";
      return renderAuthShell({
        title: "授权参数无效",
        heading: "无法发起 OAuth 授权",
        subtitle: "客户端传入的授权请求无效或已过期。",
        status: 400,
        bodyHtml: `
          <div class="gc-alert gc-alert-err">${esc(msg)}</div>
          <a class="gc-btn gc-btn-outlined gc-btn-block" href="/portal">前往个人控制台</a>
        `,
      });
    }
  }

  if (request.method === "POST") {
    const form = await request.formData();
    const handle = String(form.get("handle") ?? "");
    const decision = String(form.get("decision") ?? "");
    const useSession = String(form.get("use_session") ?? "") === "1";
    const username = String(form.get("username") ?? "");
    const password = String(form.get("password") ?? "");

    if (!handle) {
      return new Response("Missing consent handle", { status: 400 });
    }

    if (decision === "deny") {
      try {
        const denied = await env.OAUTH_PROVIDER.denyConsent(request, handle, {
          description: "The user denied access to Garmin Fitness MCP.",
        });
        return new Response(null, { status: 302, headers: denied.headers });
      } catch (err) {
        if (err instanceof AuthorizationError) {
          return new Response(`Consent session expired or invalid: ${err.message}`, { status: 400 });
        }
        throw err;
      }
    }

    let authedUser: UserRow | null = null;
    if (useSession) {
      authedUser = await getSessionUser(env.DB, request);
    }
    if (!authedUser) {
      if (await registerLoginAttempt(env, request, username)) {
        return renderAuthShell({
          title: "登录暂时受限",
          heading: "尝试次数过多",
          subtitle: "请 15 分钟后重试。",
          status: 429,
          bodyHtml: "<p>登录失败次数过多，请稍后重试。</p>",
        });
      }
      authedUser = await authenticateUser(env, username, password);
    }

    if (!authedUser) {
      return renderAuthShell({
        title: "登录验证失败",
        heading: "账号或密码不正确",
        subtitle: "请重新输入你的网关账号和密码以完成 OAuth 授权。",
        status: 401,
        bodyHtml: `
          <div class="gc-alert gc-alert-err">验证未通过，请确认用户名（管理员为 <code>owner</code>）及密码是否正确。</div>
          <form method="POST" action="/authorize">
            <input type="hidden" name="handle" value="${esc(handle)}" />
            <div class="gc-field">
              <label class="gc-label" for="username">账号</label>
              <input class="gc-input" id="username" name="username" type="text" value="${esc(username)}" required />
            </div>
            <div class="gc-field">
              <label class="gc-label" for="password">密码</label>
              <input class="gc-input" id="password" name="password" type="password" autofocus required />
            </div>
            <div class="gc-actions">
              <button class="gc-btn gc-btn-outlined" style="flex:1" type="submit" name="decision" value="deny" formnovalidate>取消</button>
              <button class="gc-btn gc-btn-primary" style="flex:1.4" type="submit" name="decision" value="approve">重试批准</button>
            </div>
          </form>
        `,
      });
    }
    if (username) await clearLoginFailures(env, request, username);

    try {
      const approved = await env.OAUTH_PROVIDER.approveConsent(request, handle, {
        remember:
          env.COOKIE_ENCRYPTION_KEY && env.COOKIE_ENCRYPTION_KEY.length >= 32
            ? { secret: env.COOKIE_ENCRYPTION_KEY, subject: authedUser.user_id }
            : undefined,
      });

      const grantedScopes =
        approved.request.scope.length > 0
          ? approved.request.scope
          : ["mcp:read", "mcp:write", "events", "offline_access"];

      const props: AuthProps = {
        userId: authedUser.user_id,
        authMethod: "oauth",
        clientId: approved.request.clientId,
      };

      const { redirectTo } = await env.OAUTH_PROVIDER.completeAuthorization({
        request: approved.request,
        userId: authedUser.user_id,
        metadata: {
          username: authedUser.username,
          displayName: authedUser.display_name,
          approvedAt: new Date().toISOString(),
        },
        scope: grantedScopes,
        props,
      });

      const headers = new Headers(approved.headers);
      headers.set("Location", redirectTo);
      return new Response(null, { status: 302, headers });
    } catch (err) {
      if (err instanceof AuthorizationError) {
        return new Response(`Consent session expired or invalid: ${err.message}`, { status: 400 });
      }
      throw err;
    }
  }

  return new Response("Method Not Allowed", { status: 405 });
}
