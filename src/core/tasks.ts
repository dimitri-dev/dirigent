import { json, tx, withDb, type Db } from './platform/db.js';
import { firstPosition, isTaskColor, orderAfterMove, orderTasks, type TaskColor } from './tasks/task-board.js';

export interface Task {
  id: number;
  text: string;
  done: boolean;
  createdAt: string;
  doneAt?: string;
  /** Optional link to a worktree session (target:branch). */
  link?: string;
  /** Its paper: one of TASK_COLORS. Absent: yellow. */
  color?: TaskColor;
  /** Its place on the board, the lowest first. Absent: its id. */
  position?: number;
}

// Tasks live in state.db's `tasks` table (db.ts), one row per task; the
// next id is meta 'tasks:nextId' so a removed task's id is never reused.
// Every change is a transaction, so concurrent `dirigent todo` and dirigent web
// edits can't clobber each other. A task's colour and position live in the
// row's JSON like the rest (no column), and `getTasks()` lists the tasks in the
// board's order (task-board.ts).

/** A stored row as a Task; a colour or position that isn't one is dropped, the task stays. */
function asTask(x: unknown): Task | null {
  if (!x || typeof x !== 'object') return null;
  const o = x as Record<string, unknown>;
  if (typeof o.id !== 'number' || typeof o.text !== 'string') return null;
  const t: Task = { id: o.id, text: o.text, done: o.done === true, createdAt: typeof o.createdAt === 'string' ? o.createdAt : '' };
  if (typeof o.doneAt === 'string') t.doneAt = o.doneAt;
  if (typeof o.link === 'string') t.link = o.link;
  if (isTaskColor(o.color)) t.color = o.color;
  if (typeof o.position === 'number' && Number.isFinite(o.position)) t.position = o.position;
  return t;
}

function all(d: Db): Task[] {
  const rows = d.prepare('SELECT data FROM tasks ORDER BY id').all() as Array<{ data: string }>;
  return orderTasks(rows.map((r) => asTask(json.parse(r.data))).filter((t): t is Task => t !== null));
}

function get(d: Db, id: number): Task | null {
  const r = d.prepare('SELECT data FROM tasks WHERE id = ?').get(id) as { data: string } | undefined;
  return r ? asTask(json.parse(r.data)) : null;
}

function put(d: Db, t: Task): void {
  d.prepare('INSERT OR REPLACE INTO tasks (id, data) VALUES (?, ?)').run(t.id, JSON.stringify(t));
}

function nextId(d: Db): number {
  const r = d.prepare("SELECT value FROM meta WHERE key = 'tasks:nextId'").get() as { value: string } | undefined;
  const max = (d.prepare('SELECT MAX(id) AS m FROM tasks').get() as { m: number | null }).m ?? 0;
  const id = Math.max(r ? Number(r.value) : 1, max + 1);
  d.prepare("INSERT OR REPLACE INTO meta (key, value) VALUES ('tasks:nextId', ?)").run(String(id + 1));
  return id;
}

/** Change one task in a transaction; null when it doesn't exist. */
function update(id: number, fn: (t: Task) => void): Task | null {
  return tx((d) => {
    const t = get(d, id);
    if (!t) return null;
    fn(t);
    put(d, t);
    return t;
  });
}

/** Every task in the board's order. */
export function getTasks(): Task[] {
  return withDb(all);
}

/** A new task goes first: it is what you are about to do. */
export async function addTask(text: string, link?: string, color?: TaskColor): Promise<Task> {
  return tx((d) => {
    const task: Task = {
      id: nextId(d),
      text,
      done: false,
      createdAt: new Date().toISOString(),
      link,
      color,
      position: firstPosition(all(d)),
    };
    put(d, task);
    return task;
  });
}

export async function completeTask(id: number): Promise<Task | null> {
  return update(id, (t) => {
    t.done = true;
    t.doneAt = new Date().toISOString();
  });
}

/** A reopened task goes first, like a new one. */
export async function uncompleteTask(id: number): Promise<Task | null> {
  return tx((d) => {
    const t = get(d, id);
    if (!t) return null;
    t.done = false;
    t.doneAt = undefined;
    t.position = firstPosition(all(d).filter((o) => o.id !== id));
    put(d, t);
    return t;
  });
}

export async function removeTask(id: number): Promise<Task | null> {
  return tx((d) => {
    const t = get(d, id);
    if (!t) return null;
    d.prepare('DELETE FROM tasks WHERE id = ?').run(id);
    return t;
  });
}

export async function editTask(id: number, text: string): Promise<Task | null> {
  return update(id, (t) => {
    t.text = text;
  });
}

export async function setTaskColor(id: number, color: TaskColor): Promise<Task | null> {
  return update(id, (t) => {
    t.color = color;
  });
}

/** `null` takes the link off. */
export async function setTaskLink(id: number, link: string | null): Promise<Task | null> {
  return update(id, (t) => {
    t.link = link ?? undefined;
  });
}

/**
 * Put an open task before another (`beforeId` null, or no longer open: at the end) and number the open tasks in
 * their new order. Null when `id` is not an open task. Done tasks are not touched. The list is read inside the
 * transaction, so a task another connection added meanwhile is in it.
 */
export async function moveTask(id: number, beforeId: number | null): Promise<Task | null> {
  return tx((d) => {
    const open = all(d).filter((t) => !t.done);
    const ids = orderAfterMove(
      open.map((t) => t.id),
      id,
      beforeId,
    );
    if (!ids) return null;
    const byId = new Map(open.map((t) => [t.id, t]));
    ids.forEach((tid, i) => {
      const t = byId.get(tid);
      if (!t || t.position === i) return;
      t.position = i;
      put(d, t);
    });
    return byId.get(id) ?? null;
  });
}
