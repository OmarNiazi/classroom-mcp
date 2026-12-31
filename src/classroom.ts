/** A small read-only client for the Google Classroom API. */

const API = 'https://classroom.googleapis.com/v1';

export interface Course {
  id: string;
  name: string;
  section?: string;
}

export interface Coursework {
  id: string;
  title: string;
  creationTime: string;
  dueDate?: { year: number; month: number; day: number } | null;
  /** In UTC. */
  dueTime?: { hours?: number; minutes?: number } | null;
  maxPoints?: number;
}

/** The longer parts, loaded only when one piece of work is opened. */
export interface CourseworkDetails {
  description?: string;
  alternateLink?: string;
  materials?: Material[];
}

export interface Submission {
  courseWorkId: string;
  state?: string;
  late?: boolean;
  assignedGrade?: number | null;
}

export interface Announcement {
  text?: string;
  creationTime: string;
  updateTime: string;
  materials?: Material[];
}

interface Attachment {
  title?: string;
  url?: string;
  alternateLink?: string;
  formUrl?: string;
}

/** Google sets exactly one of these. */
interface Material {
  /** The inner object is missing when the file was deleted or is not shared with the student. */
  driveFile?: { driveFile?: Attachment };
  link?: Attachment;
  youtubeVideo?: Attachment;
  form?: Attachment;
  gem?: Attachment;
  notebook?: Attachment;
}

/** Google said no. `status` is the HTTP status code. */
export class ClassroomError extends Error {
  readonly status: number;

  constructor(status: number) {
    super(`Google Classroom answered with status ${status}`);
    this.status = status;
  }
}

export type Classroom = ReturnType<typeof connectToClassroom>;

/** `fields` in each call asks Google for only what is used, which keeps responses small. */
export function connectToClassroom(accessToken: string, fetch: typeof globalThis.fetch = globalThis.fetch) {
  async function get(path: string, params: Record<string, string>): Promise<unknown> {
    const response = await fetch(`${API}/${path}?${new URLSearchParams(params)}`, {
      headers: { authorization: `Bearer ${accessToken}` },
    });
    if (!response.ok) throw new ClassroomError(response.status);
    return response.json();
  }

  /** Reads a list to the end, or until `isFarEnough` says the last item is all we need. */
  async function list<Item>(
    path: string,
    key: string,
    params: Record<string, string>,
    isFarEnough: (last: Item) => boolean = () => false,
  ): Promise<Item[]> {
    const items: Item[] = [];
    let pageToken: string | undefined;
    do {
      const query = { pageSize: '100', ...params, ...(pageToken && { pageToken }) };
      const page = (await get(path, query)) as Record<string, unknown> & { nextPageToken?: string };
      items.push(...((page[key] as Item[] | undefined) ?? []));
      pageToken = page.nextPageToken;

      const last = items.at(-1);
      if (last && isFarEnough(last)) break;
    } while (pageToken);
    return items;
  }

  return {
    /** Active courses the student is enrolled in, newest first. */
    courses: () =>
      list<Course>('courses', 'courses', {
        studentId: 'me',
        courseStates: 'ACTIVE',
        fields: 'nextPageToken,courses(id,name,section)',
      }),

    coursework: (course: Course) =>
      list<Coursework>(`courses/${course.id}/courseWork`, 'courseWork', {
        fields: 'nextPageToken,courseWork(id,title,creationTime,dueDate,dueTime,maxPoints)',
      }),

    courseworkDetails: async (course: Course, work: Coursework) =>
      (await get(`courses/${course.id}/courseWork/${work.id}`, {
        fields: 'description,alternateLink,materials',
      })) as CourseworkDetails,

    /** The student's own submissions. The "-" asks for all coursework in one request. */
    submissions: (course: Course) =>
      list<Submission>(`courses/${course.id}/courseWork/-/studentSubmissions`, 'studentSubmissions', {
        userId: 'me',
        fields: 'nextPageToken,studentSubmissions(courseWorkId,state,late,assignedGrade)',
      }),

    /** Everything posted since `since`, and possibly some older posts. */
    announcements: (course: Course, since: Date) =>
      list<Announcement>(
        `courses/${course.id}/announcements`,
        'announcements',
        {
          orderBy: 'updateTime desc',
          // Posts can be long, and most calls only want the last two weeks.
          pageSize: '30',
          fields: 'nextPageToken,announcements(text,creationTime,updateTime,materials)',
        },
        // A post is never updated before it is created, so nothing after this one is new enough.
        (last) => new Date(last.updateTime) < since,
      ),
  };
}

export function describeAttachments(materials: Material[] = []): { title: string; url?: string }[] {
  return materials.map((material) => {
    const { driveFile, link, youtubeVideo, form, gem, notebook } = material;
    const attachment = driveFile?.driveFile ?? link ?? youtubeVideo ?? form ?? gem ?? notebook;
    return {
      title: attachment?.title || attachment?.url || 'Untitled attachment',
      url: attachment?.alternateLink ?? attachment?.formUrl ?? attachment?.url,
    };
  });
}
