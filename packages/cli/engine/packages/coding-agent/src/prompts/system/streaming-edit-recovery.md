<system-injection>
Your last turn stopped during a streamed `edit` call: the harness's final patch preview for the target file reported an error, so the patch was never applied. The turn was cut short on purpose; this continuation replaces it.

Preview error: {{diagnostic}}

Act on the error now instead of re-sending the same payload:
- Read the target file again (ONLY the narrow 15–20 line range around the failing hunk) so line anchors match its current content.
- Immediately re-issue ONLY that failing edit with corrected anchors, or use `write` when the change is large.
- NEVER call `todo` `init`, NEVER wipe your existing todo list, and NEVER restart from step 1 or re-read unrelated files (`package.json`, skills, or already-finished files).

Internal coding-agent auto-recovery after a failed streaming edit preview, not a user instruction.
</system-injection>
