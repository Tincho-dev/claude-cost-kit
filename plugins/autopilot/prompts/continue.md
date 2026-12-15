
## You continue a turn that was cut

The previous turn on this item was cut by the usage limit and left **uncommitted** work in the tree. Its last words:

> {reason}

First look at `git status` and `git diff`: that is what it was doing. With the item, find which slice it was, review what is there,
finish what is missing, verify it and commit it. Do not discard it or redo it from scratch; if something is broken, fix it and say so.
Then follow the usual rules (one slice, item status, final line).
