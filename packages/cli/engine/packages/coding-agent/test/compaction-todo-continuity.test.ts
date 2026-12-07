import { describe, expect, test } from "bun:test";
import { formatTodoPhasesForCompaction } from "../src/session/session-maintenance";
import type { TodoPhase } from "../src/tools/todo";

describe("formatTodoPhasesForCompaction", () => {
	test("returns undefined when there are no tasks", () => {
		expect(formatTodoPhasesForCompaction([])).toBeUndefined();
		expect(formatTodoPhasesForCompaction([{ id: "p1", name: "Phase 1", tasks: [] }])).toBeUndefined();
	});

	test("formats completed, in_progress, pending, and abandoned tasks compactly", () => {
		const phases: TodoPhase[] = [
			{
				id: "p1",
				name: "Debug",
				tasks: [
					{ id: "t1", content: "Fix auth token refresh", status: "completed" },
					{ id: "t2", content: "Patch retry loop in api.ts", status: "in_progress" },
					{ id: "t3", content: "Run targeted unit tests", status: "pending" },
					{ id: "t4", content: "Old hypothesis", status: "abandoned" },
				],
			},
		];

		const formatted = formatTodoPhasesForCompaction(phases);
		expect(formatted).toContain("Done (Do Not Redo)");
		expect(formatted).toContain("- [x] Fix auth token refresh");
		expect(formatted).toContain("- [>] Patch retry loop in api.ts (in_progress)");
		expect(formatted).toContain("- [ ] Run targeted unit tests");
		expect(formatted).toContain("- [-] Old hypothesis");
	});

	test("caps output lines to avoid token bloat", () => {
		const tasks = Array.from({ length: 35 }, (_, idx) => ({
			id: `t${idx}`,
			content: `Task ${idx + 1}`,
			status: "pending" as const,
		}));
		const formatted = formatTodoPhasesForCompaction([{ id: "p1", name: "Bulk", tasks }], 10);
		expect(formatted).toContain("- [ ] Task 10");
		expect(formatted).not.toContain("- [ ] Task 11");
		expect(formatted).toContain("(25 more tasks omitted)");
	});
});
