<system-reminder>
{% if forced %}
Before substantive work, create a phased todo.

You MUST call `{{toolRefs.todo}}` first in this turn. This forced call is the one exception to `{{toolRefs.todo}}` never taking a turn of its own; later updates go beside real tool calls.
You MUST initialize the todo list with a single `init` op.
You MUST cover the entire request from investigation through implementation and verification — not just the next immediate step.
Task descriptions MUST be concise, specific 5-10 word labels.
The `init` op only accepts phase names and task-label strings; do not invent task metadata fields.

After `{{toolRefs.todo}}` succeeds, continue the request in the same turn.
Call `init` ONCE for the request; later updates MUST use `done`, `start`, or `append` on the existing list — NEVER re-run `init` mid-task or unless task state has materially changed.
{% else %}
Consider calling `{{toolRefs.todo}}` first to lay out a phased plan with a single `init` op. A good list covers the whole request — investigation through implementation and verification — not just the next step, with specific task descriptions a future turn could execute without re-planning.
A useful list keeps each task to a concise, specific 5-10 word label; the `init` op only accepts phase names and task-label strings, so don't invent extra task metadata fields.
If you create the list, call `init` ONCE for the request and continue the request in the same turn. Only update existing tasks with `done`, `start`, or `append` — NEVER re-run `init` mid-task or wipe open tasks.
{% endif %}
</system-reminder>
