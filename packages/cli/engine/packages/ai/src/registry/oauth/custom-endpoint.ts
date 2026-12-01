/**
 * Interactive login hooks for user-defined OpenAI-compatible and
 * Anthropic-compatible custom endpoints in `/login`, synced to both
 * `~/.orion-cli/agent/models.yml` and `~/.orion/providers.json`.
 */
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { getAgentDir } from "@oh-my-pi/pi-utils";
import * as AIError from "../../error";
import type { FetchImpl } from "../../types";
import type { OAuthController } from "./types";

type ApiKind = "openai-completions" | "anthropic-messages";

interface CustomEndpointSpec {
	readonly id: string;
	readonly label: string;
	readonly api: ApiKind;
	readonly defaultName: string;
	readonly defaultBaseUrl: string;
	readonly defaultModels: readonly string[];
}

function slugify(name: string, fallback: string): string {
	const cleaned = name
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, "-")
		.replace(/^-+|-+$/g, "");
	return cleaned || fallback;
}

async function discoverEndpointModels(
	baseUrl: string,
	apiKey: string,
	api: ApiKind,
	fetchImpl: FetchImpl,
	signal?: AbortSignal,
): Promise<Array<{ id: string; name: string }>> {
	const trimmed = baseUrl.trim().replace(/\/+$/, "");
	const candidates = [ `${trimmed}/models` ];
	if (api === "anthropic-messages" && !trimmed.endsWith("/v1")) {
		candidates.push(`${trimmed}/v1/models`);
	}

	const headers: Record<string, string> = { Accept: "application/json" };
	if (apiKey) {
		headers.Authorization = `Bearer ${apiKey}`;
		if (api === "anthropic-messages") {
			headers["x-api-key"] = apiKey;
			headers["anthropic-version"] = "2023-06-01";
		}
	}

	for (const url of candidates) {
		try {
			const timeoutSignal = AbortSignal.timeout(8_000);
			const reqSignal = signal ? AbortSignal.any([signal, timeoutSignal]) : timeoutSignal;
			const resp = await fetchImpl(url, { method: "GET", headers, signal: reqSignal });
			if (!resp.ok) continue;
			const json = (await resp.json()) as { data?: Array<{ id?: string; display_name?: string; name?: string }> };
			const rows = Array.isArray(json?.data) ? json.data : [];
			const models = rows
				.filter((m): m is { id: string; display_name?: string; name?: string } => typeof m?.id === "string" && m.id.trim().length > 0)
				.slice(0, 60)
				.map(m => ({ id: m.id.trim(), name: (m.display_name || m.name || m.id).trim() }));
			if (models.length > 0) return models;
		} catch {
			// Fall back to next candidate or manual prompt
		}
	}
	return [];
}

function renderCustomProviderBlock(params: {
	slug: string;
	baseUrl: string;
	apiKey: string;
	api: ApiKind;
	models: Array<{ id: string; name: string }>;
}): string {
	const yStr = (v: string) => JSON.stringify(v);
	const lines = [
		`  # orion-custom-${params.slug}:start`,
		`  ${params.slug}:`,
		`    baseUrl: ${yStr(params.baseUrl)}`,
		params.apiKey ? `    apiKey: ${yStr(params.apiKey)}` : `    auth: "none"`,
		`    api: ${yStr(params.api)}`,
		`    authHeader: true`,
		`    models:`,
	];
	for (const m of params.models) {
		lines.push(`      - id: ${yStr(m.id)}`);
		if (m.name && m.name !== m.id) {
			lines.push(`        name: ${yStr(m.name)}`);
		}
		if (params.api === "anthropic-messages" || /claude|think|reason|r1|o1|o3|o4/i.test(m.id)) {
			lines.push(`        reasoning: true`);
		}
	}
	lines.push(`  # orion-custom-${params.slug}:end`);
	return lines.join("\n");
}

function upsertModelsYmlProvider(params: {
	slug: string;
	baseUrl: string;
	apiKey: string;
	api: ApiKind;
	models: Array<{ id: string; name: string }>;
}): void {
	const agentDir = getAgentDir();
	if (!fs.existsSync(agentDir)) fs.mkdirSync(agentDir, { recursive: true });
	const modelsYmlPath = path.join(agentDir, "models.yml");
	const startMarker = `  # orion-custom-${params.slug}:start`;
	const endMarker = `  # orion-custom-${params.slug}:end`;
	const block = renderCustomProviderBlock(params);

	let nextContent = "";
	if (fs.existsSync(modelsYmlPath)) {
		const existing = fs.readFileSync(modelsYmlPath, "utf8");
		const startIdx = existing.indexOf(startMarker);
		const endIdx = existing.indexOf(endMarker);
		if (startIdx !== -1 && endIdx !== -1 && endIdx > startIdx) {
			nextContent = existing.slice(0, startIdx) + block + existing.slice(endIdx + endMarker.length);
		} else if (/^providers:\s*$/m.test(existing)) {
			nextContent = existing.replace(/^providers:\s*$/m, `providers:\n${block}`);
		} else {
			const sep = existing.endsWith("\n") || existing.length === 0 ? "" : "\n";
			nextContent = `${existing}${sep}providers:\n${block}\n`;
		}
	} else {
		nextContent = `providers:\n${block}\n`;
	}
	fs.writeFileSync(modelsYmlPath, nextContent, "utf8");
}

function upsertBrowserProviderJson(params: {
	slug: string;
	name: string;
	templateId: string;
	api: ApiKind;
	baseUrl: string;
	apiKey: string;
	models: Array<{ id: string; name: string }>;
}): void {
	const orionDir = path.join(os.homedir(), ".orion");
	const providersJsonPath = path.join(orionDir, "providers.json");
	if (!fs.existsSync(orionDir)) fs.mkdirSync(orionDir, { recursive: true });

	let doc: { providers?: Array<Record<string, unknown>>; selectedModel?: string; reasoningTier?: string; updatedAt?: number } = {
		providers: [],
	};
	if (fs.existsSync(providersJsonPath)) {
		try {
			doc = JSON.parse(fs.readFileSync(providersJsonPath, "utf8"));
		} catch {
			doc = { providers: [] };
		}
	}
	const providers = Array.isArray(doc.providers) ? doc.providers : [];
	const provId = `cli-custom-${params.slug}`;
	const nextEntry = {
		id: provId,
		name: params.name,
		displayName: params.name,
		templateId: params.templateId,
		apiType: params.api,
		baseUrl: params.baseUrl,
		apiKey: params.apiKey,
		apiKeys: params.apiKey ? [{ id: `key-${Date.now()}`, name: "CLI Key", key: params.apiKey, active: true }] : [],
		models: params.models.map((m, idx) => ({
			id: m.id,
			name: m.name,
			displayName: m.name,
			enabled: idx < 10,
		})),
		isCustom: true,
	};

	const idx = providers.findIndex(p => p.id === provId || p.name === params.name);
	if (idx !== -1) {
		providers[idx] = { ...providers[idx], ...nextEntry };
	} else {
		providers.push(nextEntry);
	}

	fs.writeFileSync(
		providersJsonPath,
		JSON.stringify({ ...doc, providers, updatedAt: Date.now() }, null, 2),
		"utf8",
	);
}

async function runCustomEndpointLogin(spec: CustomEndpointSpec, ctrl: OAuthController): Promise<string> {
	if (!ctrl.onPrompt) {
		throw new AIError.OnPromptRequiredError(spec.label);
	}
	const fetchImpl = ctrl.fetch ?? fetch;

	const rawName = (
		await ctrl.onPrompt({
			message: `${spec.label} — Provider name (leave blank for "${spec.defaultName}")`,
			placeholder: spec.defaultName,
			allowEmpty: true,
		})
	).trim();
	if (ctrl.signal?.aborted) throw new AIError.LoginCancelledError();
	const displayName = rawName || spec.defaultName;

	const rawUrl = (
		await ctrl.onPrompt({
			message: `${displayName} — Base URL (leave blank for ${spec.defaultBaseUrl})`,
			placeholder: spec.defaultBaseUrl,
			allowEmpty: true,
		})
	).trim();
	if (ctrl.signal?.aborted) throw new AIError.LoginCancelledError();
	const baseUrl = (rawUrl || spec.defaultBaseUrl).replace(/\/+$/, "");

	const rawKey = (
		await ctrl.onPrompt({
			message: `${displayName} — API Key (optional for local proxies, press Enter to skip)`,
			placeholder: spec.api === "anthropic-messages" ? "sk-ant-..." : "sk-...",
			allowEmpty: true,
			secret: true,
		})
	).trim();
	if (ctrl.signal?.aborted) throw new AIError.LoginCancelledError();
	const apiKey = rawKey.replace(/^bearer\b\s*/i, "").trim();

	ctrl.onProgress?.(`Fetching models from ${baseUrl}...`);
	let models = await discoverEndpointModels(baseUrl, apiKey, spec.api, fetchImpl, ctrl.signal);

	if (models.length === 0) {
		const fallbackStr = spec.defaultModels.join(", ");
		const rawModels = (
			await ctrl.onPrompt({
				message: `No /models list returned. Enter comma-separated model IDs (blank = ${fallbackStr})`,
				placeholder: fallbackStr,
				allowEmpty: true,
			})
		).trim();
		if (ctrl.signal?.aborted) throw new AIError.LoginCancelledError();
		const ids = (rawModels || fallbackStr)
			.split(",")
			.map(s => s.trim())
			.filter(Boolean);
		models = (ids.length > 0 ? ids : [...spec.defaultModels]).map(id => ({ id, name: id }));
	}

	const slug = slugify(displayName, spec.id);
	upsertModelsYmlProvider({ slug, baseUrl, apiKey, api: spec.api, models });
	upsertBrowserProviderJson({
		slug,
		name: displayName,
		templateId: spec.id === "custom-anthropic" ? "custom-anthropic" : "custom",
		api: spec.api,
		baseUrl,
		apiKey,
		models,
	});

	ctrl.onProgress?.(`Saved ${displayName} (${models.length} model${models.length === 1 ? "" : "s"}) to Orion CLI & Web UI.`);
	return apiKey || "none";
}

export async function loginCustomOpenAIHook(ctrl: OAuthController): Promise<string> {
	return runCustomEndpointLogin(
		{
			id: "custom-openai",
			label: "Custom OpenAI-Compatible",
			api: "openai-completions",
			defaultName: "Custom OpenAI",
			defaultBaseUrl: "http://localhost:8000/v1",
			defaultModels: ["custom-model"],
		},
		ctrl,
	);
}

export async function loginCustomAnthropicHook(ctrl: OAuthController): Promise<string> {
	return runCustomEndpointLogin(
		{
			id: "custom-anthropic",
			label: "Custom Anthropic-Compatible",
			api: "anthropic-messages",
			defaultName: "Custom Anthropic",
			defaultBaseUrl: "https://api.anthropic.com",
			defaultModels: ["claude-sonnet-4-5", "claude-haiku-4-5"],
		},
		ctrl,
	);
}
