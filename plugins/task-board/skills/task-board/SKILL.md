---
name: task-board
description: Use when someone asks to see, add, complete or delete tasks on the Task board.
metadata:
  canopy-triggers: what's on the task board | add a task to the board | mark T-3 done | clear finished tasks from the board
  canopy-non-triggers: create a task in Market Canopy Tasks | remind me tomorrow
---

# Task board

1. Before you change a task, call `list_tasks` to find its id. Never guess an id from a title.
2. To add, call `add_task` with a short title and, if one was said, `dueDate` as YYYY-MM-DD.
3. To complete, call `complete_task` with the id. Canopy asks the person first.
4. To delete, confirm which task by its id and title, then call `delete_task`. Deleting cannot be undone, and Canopy asks the person before it runs.
5. Report what each tool returned. If a tool failed, say which task and why.
