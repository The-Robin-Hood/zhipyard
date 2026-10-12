import { appendFileSync } from "node:fs";

const LOG_FILE = "/tmp/log.txt";

export function logger(text: string) {
	appendFileSync(LOG_FILE, text + "\n"); // creates file if missing, appends otherwise
}
