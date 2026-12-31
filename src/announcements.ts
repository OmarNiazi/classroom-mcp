/** Class announcements from every course, newest first, as text for an assistant. */
import { describeAttachments, type Announcement, type Classroom } from './classroom.ts';
import { findCourses, loadFromEach, type Notes } from './courses.ts';
import { daysBefore, formatTime, localClock } from './dates.ts';

const DEFAULT_WINDOW_DAYS = 14;
const PREVIEW_LENGTH = 280;

export interface AnnouncementFilter {
  course?: string;
  from?: string;
  full: boolean;
  limit: number;
}

export async function listAnnouncements(
  classroom: Classroom,
  timeZone: string,
  filter: AnnouncementFilter,
): Promise<string> {
  const notes: Notes = [];
  const toLocal = localClock(timeZone);
  const from = filter.from ?? daysBefore(toLocal(new Date()).day, DEFAULT_WINDOW_DAYS);
  // A day early, because midnight UTC is already the afternoon before in some places.
  const since = new Date(daysBefore(from, 1));

  const courses = await findCourses(classroom, filter.course, notes);
  const posts = await loadFromEach(courses, notes, async (course) => {
    const announcements = await classroom.announcements(course, since);
    return announcements.map((post) => ({ course: course.name, post, posted: toLocal(post.creationTime) }));
  });

  // Compared as dates, because Google mixes "10:00:00Z" with "10:00:00.123Z".
  const newestFirst = posts
    .filter(({ posted }) => posted.day >= from)
    .sort((a, b) => Date.parse(b.post.creationTime) - Date.parse(a.post.creationTime));
  const shown = newestFirst.slice(0, filter.limit);

  if (shown.length < newestFirst.length) {
    notes.push(`Showing ${shown.length} of ${newestFirst.length}. Narrow by course, or raise limit.`);
  }
  const heading = shown.length > 0 ? `Since ${from}. Times are ${timeZone}.` : `No announcements since ${from}.`;
  const entries = shown.map(({ course, post, posted }) => `${formatTime(posted)} | ${course}\n${formatPost(post, filter.full)}`);
  return [heading, ...entries, ...notes].join('\n\n');
}

function formatPost(post: Announcement, full: boolean): string {
  const text = post.text?.trim() || '(no text)';
  const attachments = describeAttachments(post.materials);

  if (full) return [text, ...attachments.map(({ title, url }) => `[${title}]${url ? ` ${url}` : ''}`)].join('\n');

  const oneLine = text.replace(/\s+/g, ' ');
  const hidden = oneLine.length - PREVIEW_LENGTH;
  const preview = hidden > 0 ? `${oneLine.slice(0, PREVIEW_LENGTH).trimEnd()}… (${hidden} more characters with full)` : oneLine;
  return [preview, ...attachments.map(({ title }) => `[${title}]`)].join('\n');
}
