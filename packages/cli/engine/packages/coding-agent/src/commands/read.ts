/**
 * Show what the read tool will return for a path, URL, or internal URI.
 */

import { Args, Command } from "@oh-my-pi/pi-utils/cli";
import { readHelp as commandHelp } from "../cli/command-help";
import { type ReadCommandArgs, runReadCommand } from "../cli/read-cli";
import { initTheme } from "../ui/theme/service";

export default class Read extends Command {
	static description = commandHelp.description;
	static args = {
		path: Args.string({
			description:
				"Path, URL, or internal URI to read (append :sel for line ranges or raw mode, e.g. src/foo.ts:50-100)",
			required: true,
		}),
	};

	static examples = [
		"orion read src/foo.ts",
		"orion read src/foo.ts:50-100",
		"orion read src/foo.ts:raw",
		"orion read https://example.com",
		"orion read omp://",
		"orion read issue://123",
		"orion read path/to/archive.zip:dir/file.ts",
		"orion read path/to/db.sqlite:users:42",
	];

	async run(): Promise<void> {
		const { args } = await this.parse(Read);
		const cmd: ReadCommandArgs = {
			path: args.path ?? "",
		};
		initTheme();
		await runReadCommand(cmd);
	}
}
