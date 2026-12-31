/** Coursework joined with the student's own submissions, as text for an assistant. */
import {
  describeAttachments,
  type Classroom,
  type Course,
  type Coursework,
  type CourseworkDetails,
  type Submission,
} from './classroom.ts';
import { containsWords, findCourses, loadFromEach, ToolError, toWords, type Notes } from './courses.ts';
import { daysBefore, dueTime, formatTime, localClock, sortKey, type LocalClock, type LocalTime } from './dates.ts';
import { isForOtherSection } from './sections.ts';

/** Teachers often leave old courses open, so old unfinished work is hidden unless asked for. */
const TODO_WINDOW_DAYS = 30;

const MOST_OPENED_AT_ONCE = 5;

const DONE_STATES = ['TURNED_IN', 'RETURNED'];

interface WorkItem {
  course: Course;
  work: Coursework;
  due: LocalTime | null;
  /** The due date, or the day it was posted if there is none. Used to sort and filter. */
  date: LocalTime;
  isDone: boolean;
  isOverdue: boolean;
  status: string;
}

export interface WorkFilter {
  course?: string;
  section?: string;
  status: 'todo' | 'done' | 'all';
  from?: string;
  to?: string;
  limit: number;
}

export async function listWork(classroom: Classroom, timeZone: string, filter: WorkFilter): Promise<string> {
  const notes: Notes = [];
  const toLocal = localClock(timeZone);
  const now = toLocal(new Date());
  const courses = await findCourses(classroom, filter.course, notes);
  const items = await loadFromEach(courses, notes, (course) => loadWork(classroom, course, toLocal));

  const isTodo = filter.status === 'todo';
  const from = filter.from ?? (isTodo ? daysBefore(now.day, TODO_WINDOW_DAYS) : '');
  const wanted = items.filter(
    (item) => (filter.status === 'all' || item.isDone !== isTodo) && (!filter.to || item.date.day <= filter.to),
  );
  const inRange = wanted.filter((item) => item.date.day >= from);
  const { section } = filter;
  const forStudent = section ? inRange.filter((item) => !isForOtherSection(item.work.title, section)) : inRange;

  const newestFirst = forStudent.sort((a, b) => sortKey(b.date).localeCompare(sortKey(a.date)));
  const sorted = isTodo ? upcomingFirst(newestFirst) : newestFirst;
  const shown = sorted.slice(0, filter.limit);

  if (shown.length < sorted.length) {
    notes.push(`Showing ${shown.length} of ${sorted.length}. Narrow by course or dates, or raise limit.`);
  }
  if (shown.some((item) => item.isOverdue)) {
    notes.push('Past due only means not turned in from this account. A teammate may have turned in group work.');
  }
  if (forStudent.length < inRange.length) {
    notes.push(`${inRange.length - forStudent.length} titled for other sections not shown.`);
  }
  if (!filter.from && wanted.length > inRange.length) {
    notes.push(`Nothing from before ${from} is shown. Set from to look further back.`);
  }

  const heading = shown.length > 0 ? `Times are ${timeZone}. Now: ${formatTime(now)}.` : 'Nothing found.';
  return [heading, ...shown.map(formatLine), ...notes].join('\n');
}

/** Work with a deadline ahead (soonest first), then without a deadline, then past due (newest first). */
function upcomingFirst(newestFirst: WorkItem[]): WorkItem[] {
  const upcoming = newestFirst.filter((item) => item.due && !item.isOverdue).reverse();
  const undated = newestFirst.filter((item) => !item.due);
  const pastDue = newestFirst.filter((item) => item.isOverdue);
  return [...upcoming, ...undated, ...pastDue];
}

export interface WorkChoice {
  course: string;
  title: string;
  /** A day such as "2027-01-04", or "none" for work without a deadline. */
  due?: string;
}

/** Everything about one piece of work, found by course and title, and by due date if titles repeat. */
export async function readWork(classroom: Classroom, timeZone: string, { course, title, due }: WorkChoice): Promise<string> {
  const notes: Notes = [];
  const courses = await findCourses(classroom, course, notes);
  const toLocal = localClock(timeZone);
  const items = await loadFromEach(courses, notes, (match) => loadWork(classroom, match, toLocal));

  const sameTitle = (item: WorkItem) => toWords(item.work.title).join(' ') === toWords(title).join(' ');
  const exact = items.filter(sameTitle);
  const titled = exact.length > 0 ? exact : items.filter((item) => containsWords(item.work.title, title));
  const matches = due ? titled.filter((item) => (item.due?.day ?? 'none') === due) : titled;

  // Teachers sometimes post the same title and deadline twice. No question could tell
  // those apart, so all of them are opened.
  const lookIdentical = new Set(matches.map((item) => `${item.course.id} ${item.work.title} ${item.due?.day}`)).size === 1;
  if (lookIdentical) {
    const opened = await Promise.all(
      matches.slice(0, MOST_OPENED_AT_ONCE).map(async (item) => {
        const details = await classroom.courseworkDetails(item.course, item.work);
        return formatDetails(item, details, timeZone);
      }),
    );
    if (matches.length > opened.length) notes.push(`${matches.length - opened.length} more look the same.`);
    return [opened.join('\n\n---\n\n'), ...notes].join('\n\n');
  }

  const problem = matches.length > 1 ? `Several items match "${title}"` : `Nothing matches "${title}"${due ? ` due ${due}` : ''}`;
  const closest = [matches, titled, items].find((list) => list.length > 0) ?? [];
  const choices = closest.slice(0, 30).map(formatLine);
  throw new ToolError([`${problem}. Use the course, title and due date of one of these:`, ...choices, ...notes].join('\n'));
}

async function loadWork(classroom: Classroom, course: Course, toLocal: LocalClock): Promise<WorkItem[]> {
  const [coursework, submissions] = await Promise.all([classroom.coursework(course), classroom.submissions(course)]);
  const submissionFor = new Map(submissions.map((submission) => [submission.courseWorkId, submission]));
  const now = sortKey(toLocal(new Date()));

  return coursework.map((work) => {
    // Google sometimes has no submission record for work that was never opened.
    const submission = submissionFor.get(work.id);
    const due = dueTime(work, toLocal);
    const isDone = DONE_STATES.includes(submission?.state ?? '');
    const isOverdue = !isDone && due !== null && sortKey(due) < now;
    return {
      course,
      work,
      due,
      date: due ?? toLocal(work.creationTime),
      isDone,
      isOverdue,
      status: describeStatus(work, submission, isOverdue),
    };
  });
}

function describeStatus(work: Coursework, submission: Submission | undefined, isOverdue: boolean): string {
  const grade = submission?.assignedGrade;
  const outOf = work.maxPoints ? `/${work.maxPoints}` : '';
  if (grade !== undefined && grade !== null) return `graded ${grade}${outOf}`;

  switch (submission?.state) {
    case 'TURNED_IN':
      return submission.late ? 'turned in late' : 'turned in';
    case 'RETURNED':
      return 'returned without a grade';
    default:
      return isOverdue ? 'past due, not turned in' : 'to do';
  }
}

const formatDue = (due: LocalTime | null) => (due ? formatTime(due) : 'no due date');

const formatLine = ({ due, course, work, status }: WorkItem) =>
  `- ${formatDue(due)} | ${course.name} | ${work.title} | ${status}`;

function formatDetails({ course, work, due, status }: WorkItem, details: CourseworkDetails, timeZone: string): string {
  const facts = [
    work.title,
    `Course: ${course.name}`,
    due ? `Due: ${formatTime(due)} (${timeZone})` : 'Due: no due date',
    `Status: ${status}`,
    work.maxPoints ? `Points: ${work.maxPoints}` : '',
    details.alternateLink ? `Link: ${details.alternateLink}` : '',
  ];
  const attachments = describeAttachments(details.materials).map(({ title, url }) => `- ${title}${url ? `: ${url}` : ''}`);

  const sections = [facts.filter(Boolean).join('\n'), details.description?.trim()];
  if (attachments.length > 0) sections.push(['Attachments:', ...attachments].join('\n'));
  return sections.filter(Boolean).join('\n\n');
}
