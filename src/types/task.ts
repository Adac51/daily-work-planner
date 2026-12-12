export type Priority = 'High' | 'Medium' | 'Low' | 'None';
export type Category = 'Inbox' | 'Getting Started' | 'Work' | 'School' | 'Personal' | 'Errand';
export type TaskStatus = 'todo' | 'doing' | 'done';
export type RepeatRule = 'none' | 'daily' | 'weekly';
export type PlannerView =
  | 'myDay'
  | 'today'
  | 'upcoming'
  | 'inbox'
  | 'all'
  | 'board'
  | 'calendar'
  | 'completed';
export type DisplayLayout = 'list' | 'board' | 'calendar';
export type DoneFilter = 'all' | 'not_done' | 'done';
export type SortBy = 'dueDate' | 'priority';

export interface SidebarCounts {
  inboxCount: number;
  todayCount: number;
  todayDoneCount?: number;
  todayTotalCount?: number;
  overdueCount: number;
  upcomingCount: number;
  projectCounts: Record<Category, number>;
}

export interface Subtask {
  id: string;
  title: string;
  done: boolean;
}

export interface Task {
  id: string;
  title: string;
  notes: string;
  dueDate: string | null;
  dueTime: string | null;
  reminderTime: string | null;
  repeat: RepeatRule;
  isFocus: boolean;
  recurrenceSpawned: boolean;
  priority: Priority;
  category: Category;
  label?: string | null;
  durationMinutes?: number | null;
  status: TaskStatus;
  subtasks: Subtask[];
  photoKey: string | null;
  photoMime: string | null;
  photoUrl: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface TaskInput {
  title: string;
  notes: string;
  dueDate: string | null;
  dueTime: string | null;
  reminderTime?: string | null;
  repeat?: RepeatRule;
  isFocus?: boolean;
  recurrenceSpawned?: boolean;
  priority: Priority;
  category: Category;
  label?: string | null;
  durationMinutes?: number | null;
  status: TaskStatus;
  subtasks: Subtask[];
  photoKey?: string | null;
  photoMime?: string | null;
  photoUrl?: string | null;
}
