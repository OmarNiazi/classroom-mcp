import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { createMcpHandler } from '@modelcontextprotocol/server';
import { mock } from 'node:test';
import { connectToClassroom } from '../src/classroom.ts';
import { buildServer } from '../src/mcp.ts';
import { fakeClassroom, type FakeCourse } from './fake-classroom.ts';

/** Noon on Friday 1 January 2027 in Karachi, which is five hours ahead of UTC. */
export const NOW = new Date('2027-01-01T07:00:00Z');
export const TIME_ZONE = 'Asia/Karachi';

export function freezeTime(): void {
  mock.timers.enable({ apis: ['Date'], now: NOW });
}

/** An assistant connected to the real tools, with made-up courses behind them. */
export async function connect(courses: FakeCourse[], timeZone = TIME_ZONE) {
  const google = fakeClassroom(courses);
  const classroom = connectToClassroom('google-token', google.fetch);
  const handler = createMcpHandler(() => buildServer(classroom, timeZone));
  const client = await connectClient((request) => handler.fetch(request));
  return { client, requests: google.requests, call: (name: string, args = {}) => call(client, name, args) };
}

export async function connectClient(send: (request: Request) => Promise<Response>, headers: Record<string, string> = {}) {
  const client = new Client({ name: 'test', version: '1.0.0' }, { versionNegotiation: { mode: 'auto' } });
  await client.connect(
    new StreamableHTTPClientTransport(new URL('http://localhost:8787/mcp'), {
      fetch: (url, init) => send(new Request(url, init)),
      requestInit: { headers },
    }),
  );
  return client;
}

export async function call(client: Client, name: string, args: Record<string, unknown> = {}) {
  const result = await client.callTool({ name, arguments: args });
  const text = result.content.map((part) => (part.type === 'text' ? part.text : '')).join('\n');
  return { text, isError: result.isError === true };
}
