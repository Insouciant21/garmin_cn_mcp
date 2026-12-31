import { bindings, defineConfig, exports, triggers } from "cf/config";

export default defineConfig({
	worker: {
		name: "garmin-cn-mcp",
		compatibilityDate: "2026-07-28",
		compatibilityFlags: [
			"global_fetch_strictly_public",
		],
		entrypoint: "src/index.ts",
		observability: {
			enabled: true,
		},
		domains: [
			"garmin.moeblue.top",
		],
		triggers: [
			triggers.scheduled({
				schedule: "*/30 * * * *",
			}),
		],
		env: {
			MCP_RESOURCE: bindings.text("https://garmin.moeblue.top/mcp"),
			MCP_ISSUER: bindings.text("https://garmin.moeblue.top"),
			TIMEZONE: bindings.text("Asia/Shanghai"),
			ALLOW_LOCAL_WEBHOOKS: bindings.text("false"),
			SYNC_AUTH_URL: bindings.text("https://garmin-auth.moeblue.top"),
			DB: bindings.d1({
				name: "garmin-cn-mcp",
				id: "b2dd1cbb-228f-4694-8f23-107c0bfeb5e1",
			}),
			OAUTH_KV: bindings.kv({
				id: "af599e0229ac47ea9c62b0ae43f6e732",
			}),
		},
		exports: {
			WebhookDispatcherDO: exports.durableObject({
				state: "deleted",
			}),
		},
	},
});
