/**
 * The board's tasks, in memory. A demo store: it forgets everything when the
 * process stops, and everyone who reaches the server shares one board. A real
 * server keeps tasks in a database and signs people in with OAuth, so each
 * person or organization sees only their own.
 */
export interface Task {
  id: string;
  title: string;
  dueDate: string | null;
  done: boolean;
  createdAt: string;
  completedAt: string | null;
}

export class TaskStore {
  private readonly tasks = new Map<string, Task>();
  private next = 1;

  constructor(private readonly now: () => Date = () => new Date()) {}

  list(filter: 'open' | 'done' | 'all' = 'open'): Task[] {
    return [...this.tasks.values()].filter((task) => filter === 'all' || task.done === (filter === 'done'));
  }

  add(title: string, dueDate: string | null): Task {
    const task: Task = { id: `T-${this.next++}`, title, dueDate, done: false, createdAt: this.now().toISOString(), completedAt: null };
    this.tasks.set(task.id, task);
    return task;
  }

  complete(id: string): Task {
    const task = this.get(id);
    // Completing twice keeps the first completion time: the call is idempotent.
    if (!task.done) Object.assign(task, { done: true, completedAt: this.now().toISOString() });
    return task;
  }

  remove(id: string): Task {
    const task = this.get(id);
    this.tasks.delete(id);
    return task;
  }

  private get(id: string): Task {
    const task = this.tasks.get(id);
    if (!task) throw new Error(`No task ${id}. List the tasks to find its id.`);
    return task;
  }
}
