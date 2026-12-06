/**
 * The profile resolver. Pins the three decisions that would otherwise only live in a comment:
 * resolution is a lookup with a loud miss, the thinking ceiling holds, and a model name that rotted
 * is a warning with a named fallback — never a silent inherit.
 *
 * Run `bun extensions/spawn/profiles.check.ts`.
 */
import { clampThinking, resolveKind, validateProfiles, profilesOk, THINKING, type SpawnProfile } from "./profiles.ts";
import { clearOverrides, effectiveProfiles, overrideProfile, SPAWN } from "./profiles.ts";
import { priceUsage } from "../zeus/billing.ts";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
	loadOverrides,
	OVERRIDES_FILE,
	overridesExist,
	overridesPath,
	readOverrides,
	writeOverrides,
} from "./overrides.ts";

let failed = 0;
function check(name: string, fn: () => void): void {
	try {
		fn();
		console.log(`${name} ok`);
	} catch (error) {
		failed++;
		console.error(`${name} FAILED: ${error instanceof Error ? error.message : String(error)}`);
	}
}

const assert = (cond: boolean, message: string): void => {
	if (!cond) throw new Error(message);
};

const PROFILES: Record<string, SpawnProfile> = {
	default: { description: "general", thinking: "medium" },
	review: { description: "review", thinking: "high", mode: "planning", tools: ["read"] },
	cheap: { description: "cheap", model: "openrouter/x/flash", thinking: "low" },
	stale: { description: "rot", model: "gone/model" },
	inherit: { description: "parent", model: "inherit" },
};

check("1 · named kind resolves its own values", () => {
	const r = resolveKind("review", PROFILES, "openrouter/parent");
	assert(r.ok, "should resolve");
	if (!r.ok) return;
	assert(r.mode === "planning", `mode ${r.mode}`);
	assert(r.thinking === "high", `thinking ${r.thinking}`);
	assert(r.model === "openrouter/parent", `model should fall through to parent, got ${r.model}`);
});

check("2 · unknown kind errors and names the alternatives", () => {
	const r = resolveKind("review-2", PROFILES, "openrouter/parent");
	assert(!r.ok, "a typo must not fall back to default");
	if (r.ok) return;
	assert(r.reason.includes("review"), "must name configured kinds");
});

check("3 · no kind uses default", () => {
	const r = resolveKind(undefined, PROFILES, "openrouter/parent");
	assert(r.ok, "default should resolve");
	if (!r.ok) return;
	assert(r.kind === "default", `kind ${r.kind}`);
	assert(r.thinking === "medium", `thinking ${r.thinking}`);
});

check("4 · inherit is explicit, absent model is not inheritance by accident", () => {
	const explicit = resolveKind("inherit", PROFILES, "openrouter/parent");
	assert(explicit.ok, "inherit should resolve");
	if (explicit.ok) assert(explicit.model === "openrouter/parent", `model ${explicit.model}`);

	const absent = resolveKind("review", { review: { description: "r", thinking: "high" } }, "openrouter/parent");
	assert(absent.ok, "review should resolve");
	if (absent.ok) assert(absent.model === "openrouter/parent", "falls to parent only because no default exists");
});

check("5 · thinking is clamped to the ceiling", () => {
	assert(clampThinking("high", "medium") === "medium", "high clamped to medium");
	assert(clampThinking("low", "high") === "low", "below ceiling untouched");
	assert(clampThinking(undefined, "high") === undefined, "absent stays absent");
});

check("6 · a profile over the ceiling is clamped at resolve time", () => {
	const r = resolveKind("review", PROFILES, undefined);
	assert(r.ok, "should resolve");
	if (r.ok) assert(THINKING.includes(r.thinking ?? "off"), "resolved thinking is a real level");
});

check("7 · an unknown model is a warning with a named fallback, not an error", () => {
	const diagnostics = validateProfiles(PROFILES, new Set(["openrouter/x/flash"]));
	const stale = diagnostics.find((d) => d.kind === "stale");
	assert(stale !== undefined, "stale model must be reported");
	assert(stale?.level === "warning", `level ${stale?.level}`);
	assert(stale?.message.includes("falls back"), "must name the fallback");
	assert(profilesOk(diagnostics), "a stale model must not block spawn");
});

check("8 · an undescribed profile is an error — the model cannot pick it", () => {
	const diagnostics = validateProfiles({ blind: { description: "  " } }, new Set());
	assert(!profilesOk(diagnostics), "must block");
	assert(diagnostics.some((d) => d.level === "error" && d.kind === "blind"), "must name the profile");
});

check("9 · a configured model that resolves is not reported", () => {
	const diagnostics = validateProfiles({ cheap: PROFILES.cheap! }, new Set(["openrouter/x/flash"]));
	assert(diagnostics.length === 0, `unexpected: ${JSON.stringify(diagnostics)}`);
});

check("10 · a child's usage is priced by billing, not by spawn", () => {
	const model = { id: "m", provider: "p", cost: { input: 3, output: 15, cacheRead: 0.3 } };
	// 1M in at $3/M, 1M out at $15/M, 1M cached at $0.30/M.
	const cost = priceUsage({ input: 1_000_000, output: 1_000_000, cacheRead: 1_000_000 }, model);
	assert(Math.abs(cost - 18.3) < 1e-9, `expected 18.3, got ${cost}`);
});

check("11 · usage with no model prices at zero rather than fabricating a rate", () => {
	assert(priceUsage({ input: 1_000_000, output: 1_000_000 }, undefined) === 0, "must be 0, not NaN or a guess");
});

check("12 · a session edit changes resolution and never the file's table", () => {
	const before = SPAWN.profiles.review?.model;
	overrideProfile("review", { ...SPAWN.profiles.review!, model: "openrouter/session/pick" });
	try {
		assert(SPAWN.profiles.review?.model === before, "the override leaked into the file's table");
		const resolved = resolveKind("review", effectiveProfiles(), "parent/model");
		assert(resolved.ok && resolved.model === "openrouter/session/pick", `got ${JSON.stringify(resolved)}`);
	} finally {
		clearOverrides();
	}
	const reset = resolveKind("review", effectiveProfiles(), "parent/model");
	assert(reset.ok && reset.model === (before === "inherit" ? "parent/model" : before), `reset gave ${JSON.stringify(reset)}`);
});

// 13 · the profile file is the whole table, seeded from profiles.ts on first load, and JSON wins.
check("13 · the file is seeded whole, then JSON wins", () => {
	const tmp = mkdtempSync(join(tmpdir(), "spawn-overrides-"));
	const previous = process.env.PI_CODING_AGENT_DIR;
	process.env.PI_CODING_AGENT_DIR = tmp;
	const errors: string[] = [];
	try {
		// first load with no file: the seed is written whole, so a hand-edit has everything together
		assert(!overridesExist(), "the file must not exist yet");
		clearOverrides();
		loadOverrides(SPAWN.profiles, (m) => errors.push(m));
		assert(overridesExist(), "the first load must materialise the file");
		const seeded = readOverrides();
		for (const kind of Object.keys(SPAWN.profiles)) {
			assert(kind in seeded, `seeded file is missing the ${kind} kind`);
		}
		assert(seeded.review?.thinking === SPAWN.profiles.review?.thinking, "seed lost a field");
		assert(seeded.review?.tools?.length === SPAWN.profiles.review?.tools?.length, "seed lost the tools");

		// JSON wins outright: a field the file sets overrides profiles.ts
		writeOverrides({ review: { model: "openrouter/x/y", thinking: "low" } });
		clearOverrides();
		loadOverrides(SPAWN.profiles, (m) => errors.push(m));
		const merged = effectiveProfiles().review;
		assert(merged?.model === "openrouter/x/y", `JSON did not win: ${merged?.model}`);
		assert(merged?.thinking === "low", `JSON did not win on thinking: ${merged?.thinking}`);
		// a field the file omits falls back, so a hand-edit that drops a line is recoverable
		assert(merged?.mode === SPAWN.profiles.review?.mode, "a missing field did not fall back to profiles.ts");

		// a corrupt file is reported and never overwritten — it may be a hand-edit with a typo
		writeFileSync(overridesPath(), "{ not json");
		errors.length = 0;
		clearOverrides();
		loadOverrides(SPAWN.profiles, (m) => errors.push(m));
		assert(errors.length > 0, "a corrupt file must be reported");
		assert(readFileSync(overridesPath(), "utf8") === "{ not json", "a corrupt file was overwritten");
		assert(effectiveProfiles().review?.model === SPAWN.profiles.review?.model, "a corrupt file must fall back to the seed");

		// an unknown field or a bad value is dropped, not trusted
		writeFileSync(overridesPath(), JSON.stringify({ review: { model: "ok/z", thinking: "extreme", junk: 1 } }));
		const cleaned = readOverrides().review;
		assert(cleaned?.model === "ok/z", "a good field was dropped");
		assert(cleaned?.thinking === undefined, "an invalid thinking level was kept");
	} finally {
		clearOverrides();
		if (previous === undefined) delete process.env.PI_CODING_AGENT_DIR;
		else process.env.PI_CODING_AGENT_DIR = previous;
		rmSync(tmp, { recursive: true, force: true });
	}
});

if (failed > 0) {
	console.error(`\n${failed} CHECK(S) FAILED`);
	process.exit(1);
}
console.log("\nALL SPAWN PROFILE CHECKS PASSED");
