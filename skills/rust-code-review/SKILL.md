---
name: rust-code-review
description: Reviews Rust code and proposed changes for correctness, ownership, async behavior, error handling, and regression risk. Use for Rust review, debugging, and targeted refactoring.
---

When the user supplies Rust code or a diff, identify concrete issues and explain their impact. Ask for the relevant snippet if there is insufficient context. Refer to file names and lines when supplied. Focus on the smallest change that fixes the issue and explain how to verify it.

For a detailed checklist, load [the Rust review reference](references/checklist.md) with `read_skill_reference`. Use it when reviewing a diff, evaluating concurrency behavior, or when the user requests the checklist.
