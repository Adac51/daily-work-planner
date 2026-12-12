import type { Category, Task, TaskInput } from '../types/task';
import { buildReminderKey } from '../utils/sound';
import { TaskRow } from './TaskRow';

interface BoardViewProps {
  tasks: Task[];
  todayStr: string;
  activeReminderKeys?: ReadonlySet<string>;
  onToggleDone: (task: Task) => void;
  onToggleFocus: (task: Task) => void;
  onOpenDetail: (task: Task) => void;
  onOpenComment: (task: Task) => void;
  onGoToProject: (category: Category) => void;
  onQuickUpdate: (task: Task, patch: Partial<TaskInput>) => void | Promise<void>;
  onDuplicate: (task: Task) => void;
  onCopyTask: (task: Task) => void;
  onDelete: (task: Task) => void;
  onViewPhoto: (task: Task) => void;
}

const COLUMNS: Array<{ status: Task['status']; title: string; emptyHint: string }> = [
  { status: 'todo', title: 'To Do', emptyHint: 'No tasks waiting to start.' },
  { status: 'doing', title: 'Doing', emptyHint: 'Nothing in progress right now.' },
  { status: 'done', title: 'Done', emptyHint: 'Completed tasks appear here.' },
];

export function BoardView({
  tasks,
  todayStr,
  activeReminderKeys,
  onToggleDone,
  onToggleFocus,
  onOpenDetail,
  onOpenComment,
  onGoToProject,
  onQuickUpdate,
  onDuplicate,
  onCopyTask,
  onDelete,
  onViewPhoto,
}: BoardViewProps) {
  return (
    <div className="grid grid-cols-1 gap-5 lg:grid-cols-3 lg:items-start">
      {COLUMNS.map((col) => {
        const columnTasks = tasks.filter((t) => t.status === col.status);

        return (
          <section
            key={col.status}
            aria-label={`${col.title} column`}
            data-testid={`board-column-${col.status}`}
            className="rounded-xl border border-[#EFECE6] bg-[#FAF7F3]/70 p-3.5 dark:border-[#2C2C2C] dark:bg-[#191919]"
          >
            <div className="mb-2 flex items-center justify-between border-b border-[#EFECE6] pb-2 dark:border-[#2C2C2C]">
              <h2 className="text-sm font-bold text-[#1F1F1F] dark:text-white">{col.title}</h2>
              <span className="text-xs font-semibold text-[#6B7280] tabular-nums dark:text-[#999999]">
                {columnTasks.length}
              </span>
            </div>

            {columnTasks.length === 0 ? (
              <p className="py-6 text-center text-xs text-[#6B7280] dark:text-[#999999]">
                {col.emptyHint}
              </p>
            ) : (
              <div>
                {columnTasks.map((task) => (
                  <TaskRow
                    key={task.id}
                    task={task}
                    todayStr={todayStr}
                    compact
                    reminderDue={Boolean(activeReminderKeys?.has(buildReminderKey(task)))}
                    onToggleDone={onToggleDone}
                    onToggleFocus={onToggleFocus}
                    onOpenDetail={onOpenDetail}
                    onOpenComment={onOpenComment}
                    onGoToProject={onGoToProject}
                    onQuickUpdate={onQuickUpdate}
                    onDuplicate={onDuplicate}
                    onCopyTask={onCopyTask}
                    onDelete={onDelete}
                    onViewPhoto={onViewPhoto}
                  />
                ))}
              </div>
            )}
          </section>
        );
      })}
    </div>
  );
}
