/**
 * The guard's path normalisation.
 *
 * `gate()` decides "outside the project" from the *string* the model wrote. pi resolves a
 * normalised path instead: it strips a leading `@`, expands `~/`, and converts `file://`. When the
 * gate used the raw string, `~/.bashrc` resolved to `<cwd>/~/.bashrc`, looked local, and the write
 * landed in $HOME with no confirmation. This pins the fix, because a rule that goes missing is a
 * silent bypass rather than a warning.
 *
 * Plain assertions, no framework. Exits non-zero on failure.
 */
import { homedir } from "node:os";
import { join } from "node:path";
import { isOutsideCwd } from "./gates.ts";

let failures = 0;
function check(name: string, fn: () => void): void {
	try {
		fn();
		console.log(`ok   ${name}`);
	} catch (err) {
		failures++;
		console.log(`FAIL ${name}\n     ${(err as Error).message}`);
	}
}

function assert(cond: unknown, message: string): void {
	if (!cond) throw new Error(message);
}

const CWD = "/home/robin/dev/repos/zhipyard";

check("12 · path spellings that escape the project are caught", () => {
	// The three the raw-string version let through, plus the plain one it already caught.
	for (const path of ["~/.bashrc", "@/etc/hosts", "file:///etc/hosts", "/etc/hosts", "../x"]) {
		assert(isOutsideCwd(path, CWD), `${path} must be outside the project`);
	}
	assert(isOutsideCwd("~/.ssh/config", CWD), "an absolute home path must be outside");
});

check("13 · a path inside the project stays inside", () => {
	for (const path of ["src/a.ts", "./src/a.ts", "@src/a.ts", join(CWD, "src/a.ts")]) {
		assert(!isOutsideCwd(path, CWD), `${path} must be inside the project`);
	}
});

check("14 · ~ expands to the real home, not to a literal ~ inside cwd", () => {
	// If `~` were not expanded it would resolve under CWD and be judged local — the original bug.
	assert(isOutsideCwd("~", CWD) || homedir() === CWD, "bare ~ must resolve to the real home");
});

if (failures > 0) {
	console.log(`\n${failures} FRONTLINER PATH CHECK(S) FAILED`);
	process.exit(1);
}
console.log("\nALL FRONTLINER PATH CHECKS PASSED");
