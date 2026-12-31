import assert from 'node:assert/strict';
import { test } from 'node:test';
import { connect } from './helpers.ts';

test('the tools are few, short and marked read-only', async () => {
  const { client } = await connect([]);
  const { tools } = await client.listTools();
  assert.deepEqual(tools.map(({ name }) => name), ['list_work', 'read_work', 'list_announcements', 'list_courses']);
  for (const tool of tools) {
    assert.equal(tool.annotations?.readOnlyHint, true, `${tool.name} is read-only`);
    // Text answers only: an output schema would make apps receive every answer twice.
    assert.equal(tool.outputSchema, undefined);
  }
  const sent = tools.map(({ name, description, inputSchema }) => ({ name, description, inputSchema }));
  assert.ok(JSON.stringify(sent).length < 2_000, `${JSON.stringify(sent).length} characters of definitions`);
});

test('lists every page of courses, without IDs', async () => {
  const names = ['One', 'Two', 'Three', 'Four', 'Five'];
  const { call } = await connect(names.map((name, id) => ({ id: `98765432${id}`, name, section: name === 'Two' ? 'B' : undefined })));
  assert.equal((await call('list_courses')).text, '- One\n- Two (B)\n- Three\n- Four\n- Five');
});

test('failures tell the assistant what to do next', async () => {
  for (const [status, advice] of [
    [401, /reconnect/],
    [403, /IT admin/],
    [429, /in a minute/],
    [500, /Try again/],
  ] as const) {
    const { call } = await connect([{ id: '1', name: 'Networks', failsWith: status }]);
    const { text, isError } = await call('list_work');
    assert.equal(isError, true);
    assert.match(text, advice);
  }
});

test('a wrong argument is refused with an explanation', async () => {
  const { call } = await connect([{ id: '1', name: 'Networks' }]);
  for (const from of ['tomorrow', '2027-13-45']) {
    const { text, isError } = await call('list_announcements', { from });
    assert.equal(isError, true);
    assert.match(text, /from/);
  }
});
