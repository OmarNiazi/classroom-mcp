/** A stand-in for the Google Classroom API, serving made-up courses over `fetch`. */
import type { Announcement, Course, Coursework, CourseworkDetails, Submission } from '../src/classroom.ts';

export interface FakeCourse extends Course {
  coursework?: (Partial<Coursework & CourseworkDetails> & { id: string; title: string })[];
  submissions?: Submission[];
  announcements?: (Partial<Announcement> & { creationTime: string })[];
  /** Answer every request about this course with this HTTP status. */
  failsWith?: number;
}

/** Small pages, so that every test with a few items also covers paging. */
const PAGE_SIZE = 2;

export function fakeClassroom(courses: FakeCourse[]) {
  const requests: URL[] = [];

  async function fetch(input: string | URL | Request): Promise<Response> {
    const url = new URL(input instanceof Request ? input.url : input);
    requests.push(url);
    const [, courseId, collection, itemId, nested] = url.pathname.split('/').slice(2);
    if (!courseId) return page(url, 'courses', courses.map(({ id, name, section }) => ({ id, name, section })));

    const course = courses.find(({ id }) => id === courseId);
    if (!course) return new Response('{}', { status: 404 });
    if (course.failsWith) return new Response('{}', { status: course.failsWith });
    if (nested === 'studentSubmissions') return page(url, 'studentSubmissions', course.submissions ?? []);
    if (collection === 'courseWork') {
      const all = (course.coursework ?? []).map((work) => ({ creationTime: '2026-12-20T08:00:00Z', ...work }));
      if (itemId) return Response.json(all.find(({ id }) => id === itemId));
      return page(url, 'courseWork', all.map(({ description, alternateLink, materials, ...summary }) => summary));
    }
    const posts = (course.announcements ?? []).map((post) => ({ updateTime: post.creationTime, ...post }));
    return page(url, 'announcements', posts.sort((a, b) => Date.parse(b.updateTime) - Date.parse(a.updateTime)));
  }

  return { fetch: fetch as typeof globalThis.fetch, requests };
}

function page(url: URL, key: string, items: unknown[]): Response {
  const start = Number(url.searchParams.get('pageToken') ?? 0);
  const end = start + PAGE_SIZE;
  return Response.json({
    [key]: items.slice(start, end),
    ...(end < items.length && { nextPageToken: String(end) }),
  });
}
