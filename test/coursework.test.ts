import assert from 'node:assert/strict';
import { before, test } from 'node:test';
import type { FakeCourse } from './fake-classroom.ts';
import { connect, freezeTime } from './helpers.ts';

before(freezeTime);

const january = (day: number) => ({ year: 2027, month: 1, day });
/** 23:59 in Karachi. */
const endOfDay = { hours: 18, minutes: 59 };

const networks: FakeCourse = {
  id: '1',
  name: 'Computer Networks',
  section: 'Fall 2026',
  coursework: [
    { id: 'a', title: 'Assignment # 1', dueDate: january(9), dueTime: endOfDay, maxPoints: 10 },
    { id: 'b', title: 'Quiz 2', dueDate: january(4), dueTime: endOfDay },
    { id: 'c', title: 'Lab report', dueDate: { year: 2026, month: 12, day: 28 }, dueTime: endOfDay },
  ],
  submissions: [
    { courseWorkId: 'a', state: 'CREATED' },
    { courseWorkId: 'b', state: 'NEW' },
    { courseWorkId: 'c', state: 'TURNED_IN', late: true },
  ],
};

const algorithms: FakeCourse = {
  id: '2',
  name: 'Design and Analysis of Algorithms',
  coursework: [{ id: 'd', title: 'Project', dueDate: january(6), dueTime: endOfDay, maxPoints: 100 }],
  submissions: [{ courseWorkId: 'd', state: 'NEW' }],
};

test('one call lists the work still to do in every course, soonest first', async () => {
  const { call } = await connect([networks, algorithms]);
  const { text } = await call('list_work');
  assert.equal(
    text,
    `Times are Asia/Karachi. Now: Fri 2027-01-01 12:00.
- Mon 2027-01-04 23:59 | Computer Networks | Quiz 2 | to do
- Wed 2027-01-06 23:59 | Design and Analysis of Algorithms | Project | to do
- Sat 2027-01-09 23:59 | Computer Networks | Assignment # 1 | to do`,
  );
});

test('work without a submission record still counts as to do', async () => {
  const { call } = await connect([{ ...algorithms, submissions: [] }]);
  assert.match((await call('list_work')).text, /Project \| to do/);
});

test('old unfinished work is left out without counting it, and the answer says so', async () => {
  const old = { id: 'old', title: 'Forgotten', dueDate: { year: 2026, month: 3, day: 1 }, dueTime: endOfDay };
  const { call } = await connect([{ ...algorithms, coursework: [...algorithms.coursework!, old] }]);

  const byDefault = await call('list_work');
  assert.doesNotMatch(byDefault.text, /Forgotten/);
  assert.match(byDefault.text, /Nothing from before 2026-12-02 is shown/);
  assert.match((await call('list_work', { from: '2026-01-01' })).text, /Forgotten \| past due, not turned in/);
});

test('from and to limit the due date', async () => {
  const { call } = await connect([networks, algorithms]);
  const { text } = await call('list_work', { from: '2027-01-05', to: '2027-01-08' });
  assert.match(text, /Project/);
  assert.doesNotMatch(text, /Quiz 2|Assignment/);
});

test('work without a deadline comes last and has no invented time', async () => {
  const undated = { id: 'u', title: 'Reading' };
  const { call } = await connect([{ ...networks, coursework: [undated, ...networks.coursework!] }]);
  assert.match((await call('list_work')).text, /- no due date \| Computer Networks \| Reading \| to do$/);
});

test('a due date without a time stays on the day the teacher picked', async () => {
  for (const dueTime of [undefined, null]) {
    const { call } = await connect([{ ...algorithms, coursework: [{ id: 'd', title: 'Project', dueDate: january(6), dueTime }] }]);
    assert.match((await call('list_work')).text, /- Wed 2027-01-06 \| /);
  }
});

test('finished work shows grades, and an empty grade is not a grade', async () => {
  const { call } = await connect([
    {
      ...networks,
      submissions: [
        { courseWorkId: 'a', state: 'RETURNED', assignedGrade: 0 },
        { courseWorkId: 'b', state: 'TURNED_IN', assignedGrade: null },
        { courseWorkId: 'c', state: 'TURNED_IN', late: true },
      ],
    },
  ]);
  const { text } = await call('list_work', { status: 'done' });
  assert.deepEqual(text.split('\n').slice(1), [
    '- Sat 2027-01-09 23:59 | Computer Networks | Assignment # 1 | graded 0/10',
    '- Mon 2027-01-04 23:59 | Computer Networks | Quiz 2 | turned in',
    '- Mon 2026-12-28 23:59 | Computer Networks | Lab report | turned in late',
  ]);
});

test('a long list is cut at the limit, and the answer says so', async () => {
  const { call } = await connect([networks, algorithms]);
  const { text } = await call('list_work', { limit: 1 });
  assert.match(text, /Quiz 2/);
  assert.match(text, /Showing 1 of 3/);
});

test('one unreadable course does not hide the others', async () => {
  const { call } = await connect([algorithms, { id: '3', name: 'Broken', failsWith: 500 }]);
  const { text, isError } = await call('list_work');
  assert.equal(isError, false);
  assert.match(text, /Project/);
  assert.match(text, /Could not read: Broken\./);
});

test('stays within the request limit of the free Cloudflare plan', async () => {
  const many = Array.from({ length: 30 }, (_, index) => ({ id: `${index}`, name: `Course ${index}` }));
  const { call, requests } = await connect(many);
  const { text } = await call('list_work');
  assert.match(text, /Only the newest 20 of 30 courses were checked/);
  assert.equal(requests.filter(({ pathname }) => pathname !== '/v1/courses').length, 40);
});

test('an unknown course gets the list of real ones', async () => {
  const { call } = await connect([networks, algorithms]);
  const { text, isError } = await call('list_work', { course: 'CNET' });
  assert.equal(isError, true);
  assert.equal(
    text,
    'No course matches "CNET". Active courses:\n- Computer Networks (Fall 2026)\n- Design and Analysis of Algorithms',
  );
});

test('read_work finds an item by a loose title and shows everything about it', async () => {
  const materials = [
    { driveFile: { driveFile: { title: 'Spec.pdf', alternateLink: 'https://drive.google.com/spec' } } },
    { driveFile: {} },
    { form: { title: 'Sign up', formUrl: 'https://forms.google.com/x' } },
  ];
  const detailed = { ...networks.coursework![0]!, description: 'Answer all parts.\n\nNo late work.', materials, alternateLink: 'https://classroom.google.com/a' };
  const { call } = await connect([{ ...networks, coursework: [detailed, networks.coursework![1]!] }]);
  assert.equal(
    (await call('read_work', { course: 'networks', title: 'assignment 1' })).text,
    `Assignment # 1
Course: Computer Networks
Due: Sat 2027-01-09 23:59 (Asia/Karachi)
Status: to do
Points: 10
Link: https://classroom.google.com/a

Answer all parts.

No late work.

Attachments:
- Spec.pdf: https://drive.google.com/spec
- Untitled attachment
- Sign up: https://forms.google.com/x`,
  );
});

test('read_work prefers an exact title, and lists the choices when it is unsure', async () => {
  const titles = ['Quiz 1', 'Quiz 10', 'Quiz 11'].map((title, index) => ({ id: `${index}`, title }));
  const { call } = await connect([{ id: '1', name: 'Networks', coursework: titles }]);
  assert.match((await call('read_work', { course: 'Networks', title: 'quiz 1' })).text, /^Quiz 1\n/);

  const vague = await call('read_work', { course: 'Networks', title: 'quiz' });
  assert.equal(vague.isError, true);
  assert.match(vague.text, /Several items match "quiz"[\s\S]*- no due date \| Networks \| Quiz 10/);
  assert.match((await call('read_work', { course: 'Networks', title: 'essay' })).text, /Nothing matches "essay"[\s\S]*Quiz 11/);
});

test('work ahead comes before work that is past due', async () => {
  const missed = { id: 'm', title: 'Group project', dueDate: { year: 2026, month: 12, day: 20 }, dueTime: endOfDay };
  const undated = { id: 'u', title: 'Reading' };
  const { call } = await connect([{ ...networks, coursework: [missed, undated, networks.coursework![1]!] }]);
  assert.deepEqual((await call('list_work')).text.split('\n').slice(1), [
    '- Mon 2027-01-04 23:59 | Computer Networks | Quiz 2 | to do',
    '- no due date | Computer Networks | Reading | to do',
    '- Sun 2026-12-20 23:59 | Computer Networks | Group project | past due, not turned in',
    'Past due only means not turned in from this account. A teammate may have turned in group work.',
  ]);
});

test('a section hides work titled for other sections, and the answer says how much', async () => {
  const titles = ['Sec C: Task 15', 'Sec G : Task 15', 'Submission Portal- @CS D', 'Project'];
  const { call } = await connect([{ id: '1', name: 'Lab', coursework: titles.map((title, id) => ({ id: `${id}`, title })) }]);

  const { text } = await call('list_work', { section: 'c' });
  assert.match(text, /Sec C: Task 15/);
  assert.match(text, /Project/);
  assert.doesNotMatch(text, /Sec G|CS D/);
  assert.match(text, /2 titled for other sections not shown\./);
  assert.match((await call('list_work')).text, /Sec G : Task 15/);
});

test('items that share a title are told apart by due date', async () => {
  const portal = (id: string, dueDate?: ReturnType<typeof january>) => ({ id, title: 'Submission Portal- @CS C', dueDate, dueTime: endOfDay, description: `Portal ${id}` });
  const { call } = await connect([{ id: '1', name: 'Writing', coursework: [portal('1', january(5)), portal('2', january(9)), portal('3')] }]);
  const open = (due?: string) => call('read_work', { course: 'Writing', title: 'Submission Portal- @CS C', due });

  const unclear = await open();
  assert.equal(unclear.isError, true);
  assert.match(unclear.text, /due date of one of these:\n- Tue 2027-01-05 23:59 \| [\s\S]*- no due date \|/);
  assert.match((await open('2027-01-09')).text, /Portal 2$/);
  assert.match((await open('none')).text, /Portal 3$/);
  assert.match((await open('2027-01-10')).text, /Nothing matches "Submission Portal- @CS C" due 2027-01-10[\s\S]*2027-01-09/);
});

test('items that look exactly the same are all opened', async () => {
  const twin = (id: string) => ({ id, title: 'Portal', dueDate: january(5), dueTime: endOfDay, description: `Copy ${id}` });
  const { call } = await connect([{ id: '1', name: 'Writing', coursework: [twin('1'), twin('2')] }]);
  const { text, isError } = await call('read_work', { course: 'Writing', title: 'Portal' });
  assert.equal(isError, false);
  assert.match(text, /Copy 1\n\n---\n\nPortal\n[\s\S]*Copy 2$/);
});
