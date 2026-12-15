# Rust review checklist

- Check ownership and borrowing at API boundaries and verify that clones or allocations are necessary.
- Check panic paths and whether errors are propagated with enough context.
- Check async cancellation, lock lifetimes across await points, and partial updates.
- Check boundary inputs and existing callers for regressions.
- If verification is possible, propose the smallest targeted check and distinguish observed findings from assumptions.
