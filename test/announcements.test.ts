import assert from 'node:assert/strict';
import { before, test } from 'node:test';
import type { FakeCourse } from './fake-classroom.ts';
import { connect, freezeTime } from './helpers.ts';

before(freezeTime);

const networks: FakeCourse = {
  id: '1',
  name: 'Computer Networks',
  announcements: [
    { text: 'Whole second', creationTime: '2026-12-30T10:00:00Z' },
    { text: 'A moment later', creationTime: '2026-12-30T10:00:00.123Z' },
    { text: 'Ancient', creationTime: '2026-09-01T10:00:00Z' },
  ],
};
const algorithms: FakeCourse = {
  id: '2',
  name: 'Algorithms',
  announcements: [{ text: 'Marks\nuploaded', creationTime: '2026-12-31T20:30:00Z', materials: [{ link: { url: 'https://x.test/marks' } }] }],
};

test('lists recent posts from every course, newest first', async () => {
  const { call } = await connect([networks, algorithms]);
  assert.equal(
    (await call('list_announcements')).text,
    `Since 2026-12-18. Times are Asia/Karachi.

Fri 2027-01-01 01:30 | Algorithms
Marks uploaded
[https://x.test/marks]

Wed 2026-12-30 15:00 | Computer Networks
A moment later

Wed 2026-12-30 15:00 | Computer Networks
Whole second`,
  );
});

test('stops reading pages once posts are older than asked for', async () => {
  const old = Array.from({ length: 40 }, () => ({ text: 'Old', creationTime: '2026-09-01T10:00:00Z' }));
  const { call, requests } = await connect([{ ...networks, announcements: [...networks.announcements!, ...old] }]);
  await call('list_announcements');
  assert.equal(requests.filter(({ pathname }) => pathname.endsWith('/announcements')).length, 2);
});

test('an old post edited recently does not count as new', async () => {
  const edited = { text: 'Edited', creationTime: '2026-09-01T10:00:00Z', updateTime: '2026-12-31T10:00:00Z' };
  const { call } = await connect([{ ...networks, announcements: [edited, ...networks.announcements!] }]);
  const { text } = await call('list_announcements');
  assert.doesNotMatch(text, /Edited/);
  assert.match(text, /Whole second/);
});

test('long posts are cut short unless asked for in full', async () => {
  const long = { text: 'word '.repeat(200), creationTime: '2026-12-30T10:00:00Z' };
  const { call } = await connect([{ id: '1', name: 'Networks', announcements: [long] }]);
  const preview = (await call('list_announcements')).text;
  assert.match(preview, /… \(719 more characters with full\)$/);
  assert.ok(preview.length < 450);
  assert.ok((await call('list_announcements', { full: true })).text.length > 990);
});

test('says so when there is nothing recent, and reads further back when asked', async () => {
  const { call } = await connect([{ ...networks, announcements: networks.announcements!.slice(2) }]);
  assert.equal((await call('list_announcements')).text, 'No announcements since 2026-12-18.');
  assert.match((await call('list_announcements', { from: '2026-08-01' })).text, /Ancient/);
});
