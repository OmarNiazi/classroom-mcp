/** Choosing courses by name, and reading several of them at once. */
import type { Classroom, Course } from './classroom.ts';

/** A message meant for the assistant, saying what to do differently. */
export class ToolError extends Error {}

/**
 * Cloudflare's free plan allows 50 requests per tool call, and coursework needs two per
 * course. Google lists the newest courses first, so the ones left out are the oldest.
 */
const MAX_COURSES = 20;

/** Notes about anything missing from an answer, so that a gap never looks like "nothing there". */
export type Notes = string[];

/** Courses whose name or section contains every word of `query`, or all courses without one. */
export async function findCourses(classroom: Classroom, query: string | undefined, notes: Notes): Promise<Course[]> {
  const all = await classroom.courses();
  if (all.length === 0) throw new ToolError('This student has no active courses.');

  const matches = query ? all.filter((course) => containsWords(`${course.name} ${course.section ?? ''}`, query)) : all;
  if (matches.length === 0) {
    throw new ToolError(`No course matches "${query}". Active courses:\n${all.map(formatCourse).join('\n')}`);
  }

  const checked = matches.slice(0, MAX_COURSES);
  if (matches.length > checked.length) {
    notes.push(`Only the newest ${checked.length} of ${matches.length} courses were checked. Set course to check another.`);
  }
  return checked;
}

export const formatCourse = ({ name, section }: Course) => (section ? `- ${name} (${section})` : `- ${name}`);

/** Loads something for each course. One unreadable course is noted instead of failing the rest. */
export async function loadFromEach<Item>(
  courses: Course[],
  notes: Notes,
  load: (course: Course) => Promise<Item[]>,
): Promise<Item[]> {
  const results = await Promise.allSettled(courses.map(load));

  const failures = results.filter((result) => result.status === 'rejected');
  if (failures.length === courses.length) throw failures[0]!.reason;

  const unreadable = courses.filter((_, index) => results[index]!.status === 'rejected');
  if (unreadable.length > 0) notes.push(`Could not read: ${unreadable.map((course) => course.name).join(', ')}.`);

  return results.flatMap((result) => (result.status === 'fulfilled' ? result.value : []));
}

/** Ignores case and punctuation, so "assignment 1" finds "Assignment # 1". */
export function containsWords(text: string, query: string): boolean {
  const words = toWords(text);
  return toWords(query).every((wanted) => words.some((word) => word.startsWith(wanted)));
}

export const toWords = (text: string) => text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
