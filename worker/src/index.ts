import OAuthProvider, { type OAuthResourceContext } from "@cloudflare/workers-oauth-provider";
import { handleAuthorizeRequest } from "./auth/authorize";
import { purgeExpiredSubscriptions } from "./events/mcp-events";
import { evaluateStalledSyncs, purgeOldSyncAttentionEvents } from "./events/sync-attention";
import { handleInternalRoute } from "./internal/routes";
import { handleMcpHttpRequest } from "./mcp/handler";
import { expireSyncRequests } from "./repository";
import { purgeExpiredSessions, resolveUserByPat } from "./users";
import { handleWebRoute } from "./web/portal";
import type { AuthProps, Env } from "./types";

const mcpApiHandler = {
  async fetch(
    request: Request,
    env: Env,
    ctx: ExecutionContext,
  ): Promise<Response> {
    const resourceCtx = ctx as OAuthResourceContext<AuthProps>;
    const auth: AuthProps = resourceCtx.props ?? {
      userId: resourceCtx.auth?.userId ?? "owner",
      authMethod: "oauth",
      clientId: resourceCtx.auth?.clientId,
    };
    return handleMcpHttpRequest(request, env, auth);
  },
};

const defaultHandler = {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname === "/authorize") {
      return handleAuthorizeRequest(request, env);
    }

    if (url.pathname.startsWith("/internal/")) {
      return handleInternalRoute(request, env, ctx);
    }

    if (url.pathname === "/health") {
      return Response.json({
        status: "ok",
        service: "garmin-cn-mcp",
        mode: "multi-tenant",
        protocol: "2026-07-28",
        time: new Date().toISOString(),
      });
    }

    const webResp = await handleWebRoute(request, env);
    if (webResp) return webResp;

    return Response.json({ error: "Not Found" }, { status: 404 });
  },
};

const providerCache = new Map<string, OAuthProvider<Env>>();

function getProvider(env: Env): OAuthProvider<Env> {
  const resource = env.MCP_RESOURCE || "https://garmin.example.com/mcp";
  const issuer = env.MCP_ISSUER || new URL(resource).origin;
  const cacheKey = `${resource}|${issuer}`;
  const cached = providerCache.get(cacheKey);
  if (cached) return cached;

  const provider = new OAuthProvider<Env>({
    apiRoute: "/mcp",
    apiHandler: mcpApiHandler,
    defaultHandler,
    authorizeEndpoint: "/authorize",
    tokenEndpoint: "/oauth/token",
    clientRegistrationEndpoint: "/oauth/register",
    scopesSupported: ["mcp:read", "mcp:write", "events", "offline_access"],
    requiredScopes: ["mcp:read"],
    resourceMetadata: {
      resource,
      authorization_servers: [issuer],
      resource_name: "Garmin Fitness & Coach MCP",
    },
    clientIdMetadataDocumentEnabled: false,
    allowPrivateUseRedirectUris: true,
    accessTokenTTL: 3600,
    refreshTokenTTL: 30 * 24 * 3600,
    refreshTokenIdleTTL: 30 * 24 * 3600,
    resolveExternalToken: async ({ token, env: reqEnv }) => {
      const user = await resolveUserByPat(reqEnv, token);
      if (!user) return null;
      return {
        props: {
          userId: user.user_id,
          authMethod: "pat",
          clientId: `pat:${user.user_id}`,
        } satisfies AuthProps,
        audience: resource,
      };
    },
  });

  providerCache.set(cacheKey, provider);
  return provider;
}

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    return getProvider(env).fetch(request, env, ctx);
  },

  async scheduled(controller: ScheduledController, env: Env, _ctx: ExecutionContext): Promise<void> {
    const hourUtc = new Date(controller.scheduledTime ?? Date.now()).getUTCHours();
    const minuteUtc = new Date(controller.scheduledTime ?? Date.now()).getUTCMinutes();
    const tasks: Promise<unknown>[] = [
      purgeExpiredSubscriptions(env.DB),
      purgeExpiredSessions(env.DB),
      expireSyncRequests(env.DB).run(),
      purgeOldSyncAttentionEvents(env.DB),
      evaluateStalledSyncs({ env }).catch((err) => {
        console.error("[mcp] stalled sync evaluation failed", err);
      }),
    ];
    if (hourUtc % 6 === 0 && minuteUtc === 0) {
      tasks.push(getProvider(env).purgeExpiredData(env));
    }
    await Promise.all(tasks);
  },
};
