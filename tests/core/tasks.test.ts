import { beforeEach, describe, expect, it } from 'vitest';
import { withDb } from '../../src/core/platform/db.js';
import { addTask, completeTask, getTasks, moveTask, removeTask, setTaskColor, setTaskLink, uncompleteTask } from '../../src/core/tasks.js';

// Each test file has its own temp HOME (tests/setup): this is a database of its own.
const clear = () =>
  withDb((d) => {
    d.prepare('DELETE FROM tasks').run();
  });
const putRaw = (id: number, data: unknown) =>
  withDb((d) => {
    d.prepare('INSERT OR REPLACE INTO tasks (id, data) VALUES (?, ?)').run(id, JSON.stringify(data));
  });
const rowOf = (id: number) =>
  withDb((d) => JSON.parse((d.prepare('SELECT data FROM tasks WHERE id = ?').get(id) as { data: string }).data) as Record<string, unknown>);
const ids = () => getTasks().map((t) => t.id);

beforeEach(clear);

describe('a row read from the store', () => {
  it('one without a colour or position is yellow (no colour) and in id order', () => {
    putRaw(7, { id: 7, text: 'b', done: false, createdAt: 'x' });
    putRaw(3, { id: 3, text: 'a', done: false, createdAt: 'x' });
    const got = getTasks();
    expect(got.map((t) => t.id)).toEqual([3, 7]);
    expect(got[0].color).toBeUndefined();
    expect(got[0].position).toBeUndefined();
  });

  it('a colour that is not one of the six is dropped, the task stays', () => {
    putRaw(1, { id: 1, text: 'a', done: false, createdAt: 'x', color: 'teal' });
    putRaw(2, { id: 2, text: 'b', done: false, createdAt: 'x', color: 4 });
    putRaw(3, { id: 3, text: 'c', done: false, createdAt: 'x', color: 'blue' });
    expect(getTasks().map((t) => t.color)).toEqual([undefined, undefined, 'blue']);
  });

  it('a position that is not a finite number is dropped, the task stays', () => {
    putRaw(1, { id: 1, text: 'a', done: false, createdAt: 'x', position: 'first' });
    putRaw(2, { id: 2, text: 'b', done: false, createdAt: 'x', position: null });
    putRaw(3, { id: 3, text: 'c', done: false, createdAt: 'x', position: -2 });
    const got = getTasks();
    expect(got.map((t) => t.position)).toEqual([-2, undefined, undefined]);
    expect(got.map((t) => t.id)).toEqual([3, 1, 2]);
  });

  it('a row that is not a task is left out', () => {
    putRaw(1, { id: 1, text: 'a', done: false, createdAt: 'x' });
    putRaw(2, 'nonsense');
    putRaw(3, { id: 3 });
    expect(ids()).toEqual([1]);
  });
});

describe('adding and reopening put a task first', () => {
  it('the first task is at 0; each new one goes before the others', async () => {
    const a = await addTask('a');
    expect(a.position).toBe(0);
    const b = await addTask('b');
    const c = await addTask('c');
    expect(b.position).toBeLessThan(a.position!);
    expect(c.position).toBeLessThan(b.position!);
    expect(ids()).toEqual([c.id, b.id, a.id]);
  });

  it('a new task goes before rows from before the board, which sit at their ids', async () => {
    putRaw(5, { id: 5, text: 'old', done: false, createdAt: 'x' });
    putRaw(9, { id: 9, text: 'older', done: false, createdAt: 'x' });
    const n = await addTask('new');
    expect(n.position).toBe(4);
    expect(ids()).toEqual([n.id, 5, 9]);
  });

  it('it keeps its link and colour', async () => {
    const t = await addTask('x', 'api:main', 'pink');
    expect(t).toMatchObject({ link: 'api:main', color: 'pink' });
    expect(getTasks()[0]).toMatchObject({ link: 'api:main', color: 'pink' });
  });

  it('a reopened task goes first, a done one keeps its place', async () => {
    const a = await addTask('a');
    const b = await addTask('b');
    const c = await addTask('c');
    await completeTask(a.id);
    expect(ids()).toEqual([c.id, b.id, a.id]);
    const back = await uncompleteTask(a.id);
    expect(back).toMatchObject({ done: false });
    expect(back?.doneAt).toBeUndefined();
    expect(ids()).toEqual([a.id, c.id, b.id]);
  });

  it('reopening the only task, or one that is not there', async () => {
    const a = await addTask('a');
    await completeTask(a.id);
    expect((await uncompleteTask(a.id))?.position).toBe(0);
    expect(await uncompleteTask(999)).toBeNull();
  });
});

describe('colour and link', () => {
  it('setTaskColor paints it, and nothing else changes', async () => {
    const a = await addTask('a', 'api:main');
    const got = await setTaskColor(a.id, 'green');
    expect(got).toMatchObject({ color: 'green', text: 'a', link: 'api:main', position: a.position });
    expect(rowOf(a.id).color).toBe('green');
    expect(await setTaskColor(999, 'green')).toBeNull();
  });

  it('setTaskLink sets and clears it', async () => {
    const a = await addTask('a');
    expect((await setTaskLink(a.id, 'api:feat/x'))?.link).toBe('api:feat/x');
    expect(rowOf(a.id).link).toBe('api:feat/x');
    expect((await setTaskLink(a.id, null))?.link).toBeUndefined();
    expect(rowOf(a.id)).not.toHaveProperty('link');
    expect(await setTaskLink(999, 'a:b')).toBeNull();
  });
});

describe('moveTask', () => {
  it('puts an open task before another, or at the end', async () => {
    const [a, b, c, d] = [await addTask('a'), await addTask('b'), await addTask('c'), await addTask('d')];
    // The board reads d c b a.
    expect(ids()).toEqual([d.id, c.id, b.id, a.id]);
    expect((await moveTask(a.id, c.id))?.id).toBe(a.id);
    expect(ids()).toEqual([d.id, a.id, c.id, b.id]);
    await moveTask(d.id, null);
    expect(ids()).toEqual([a.id, c.id, b.id, d.id]);
  });

  it('numbers the open tasks 0, 1, 2 … in their new order', async () => {
    const [a, b, c] = [await addTask('a'), await addTask('b'), await addTask('c')];
    await moveTask(a.id, c.id);
    expect(getTasks().map((t) => t.position)).toEqual([0, 1, 2]);
    expect(ids()).toEqual([a.id, c.id, b.id]);
  });

  it('a before-id that is done or gone: at the end', async () => {
    const [a, b, c] = [await addTask('a'), await addTask('b'), await addTask('c')];
    await completeTask(b.id);
    await moveTask(c.id, b.id);
    expect(
      getTasks()
        .filter((t) => !t.done)
        .map((t) => t.id),
    ).toEqual([a.id, c.id]);
    await moveTask(a.id, 999);
    expect(
      getTasks()
        .filter((t) => !t.done)
        .map((t) => t.id),
    ).toEqual([c.id, a.id]);
  });

  it('null for a task that is done or not there, and nothing is written', async () => {
    const a = await addTask('a');
    const b = await addTask('b');
    await completeTask(a.id);
    const before = getTasks();
    expect(await moveTask(a.id, b.id)).toBeNull();
    expect(await moveTask(999, null)).toBeNull();
    expect(getTasks()).toEqual(before);
  });

  it('does not touch the done tasks', async () => {
    const [a, b, c] = [await addTask('a'), await addTask('b'), await addTask('c')];
    await completeTask(b.id);
    const done = rowOf(b.id);
    await moveTask(c.id, null);
    await moveTask(a.id, c.id);
    expect(rowOf(b.id)).toEqual(done);
  });

  it('writes only the tasks whose place changed', async () => {
    const [a, b, c] = [await addTask('a'), await addTask('b'), await addTask('c')];
    await moveTask(c.id, c.id); // numbers 0, 1, 2
    const untouched = rowOf(c.id);
    await moveTask(b.id, a.id); // c stays first
    expect(rowOf(c.id)).toEqual(untouched);
  });

  it('a task another connection added meanwhile is still listed', async () => {
    const a = await addTask('a');
    const b = await addTask('b');
    // A drag from a page that has not seen the newest task yet: it names two ids and nothing else.
    const late = await addTask('late');
    await moveTask(a.id, b.id);
    expect(ids()).toEqual([late.id, a.id, b.id]);
  });

  it('then a new task is still first', async () => {
    const a = await addTask('a');
    const b = await addTask('b');
    await moveTask(a.id, b.id);
    const n = await addTask('n');
    expect(ids()[0]).toBe(n.id);
  });

  it('removing a task leaves the others in order', async () => {
    const [a, b, c] = [await addTask('a'), await addTask('b'), await addTask('c')];
    await moveTask(a.id, c.id);
    await removeTask(b.id);
    expect(ids()).toEqual([a.id, c.id]);
  });
});
