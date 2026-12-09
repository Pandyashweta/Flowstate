import React, { useMemo, useState } from 'react';
import {
  Check,
  Columns3,
  List,
  Plus,
  Trash2,
} from 'lucide-react';
import {
  PriorityLevel,
  TaskItem,
  TaskStatus,
  TeamMember,
  UserProfile,
  Workflow,
  Workspace,
} from '../types';

interface TasksViewProps {
  tasks: TaskItem[];
  workflows: Workflow[];
  workspace?: Workspace | null;
  profile?: UserProfile | null;
  teamMembers?: TeamMember[];
  searchQuery: string;
  onCreateTask: (input: {
    workflowId: string;
    title: string;
    description: string;
    assignee: string;
    department: string;
    priority: PriorityLevel;
    status: TaskStatus;
    dueDate: string;
    dependencies: string[];
    integrationAction?: string;
    requiresApproval?: boolean;
  }) => Promise<string | undefined>;
  onUpdateTaskStatus: (task: TaskItem, status: TaskStatus) => Promise<void>;
  onAddComment: (task: TaskItem, text: string) => Promise<void>;
  onDeleteTask: (taskId: string) => Promise<void>;
}

const TASK_COLUMNS: { id: TaskStatus; label: string }[] = [
  { id: 'backlog', label: 'Backlog' },
  { id: 'todo', label: 'To do' },
  { id: 'in_progress', label: 'In progress' },
  { id: 'blocked', label: 'Blocked' },
  { id: 'completed', label: 'Done' },
];

export const TasksView: React.FC<TasksViewProps> = ({
  tasks,
  workspace,
  profile,
  searchQuery,
  onCreateTask,
  onUpdateTaskStatus,
  onDeleteTask,
}) => {
  const [viewMode, setViewMode] = useState<'list' | 'board'>('list');
  const [newTitle, setNewTitle] = useState('');
  const [newDue, setNewDue] = useState(new Date().toISOString().slice(0, 10));
  const [adding, setAdding] = useState(false);
  const [draggedId, setDraggedId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  const filteredTasks = useMemo(() => {
    if (!searchQuery.trim()) return tasks;
    const q = searchQuery.toLowerCase();
    return tasks.filter(
      (t) =>
        t.title.toLowerCase().includes(q) ||
        t.assignee.toLowerCase().includes(q) ||
        t.department.toLowerCase().includes(q)
    );
  }, [tasks, searchQuery]);

  const groupedByDate = useMemo(() => {
    const todayStr = new Date().toISOString().slice(0, 10);
    const weekEndStr = new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10);

    const today: TaskItem[] = [];
    const thisWeek: TaskItem[] = [];
    const later: TaskItem[] = [];
    const completed: TaskItem[] = [];

    for (const t of filteredTasks) {
      if (t.status === 'completed') {
        completed.push(t);
      } else if (!t.dueDate || t.dueDate <= todayStr) {
        today.push(t);
      } else if (t.dueDate <= weekEndStr) {
        thisWeek.push(t);
      } else {
        later.push(t);
      }
    }

    return [
      { id: 'today', label: 'Today', items: today },
      { id: 'week', label: 'This week', items: thisWeek },
      { id: 'later', label: 'Later', items: later },
      { id: 'done', label: 'Completed', items: completed },
    ];
  }, [filteredTasks]);

  const handleInlineAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTitle.trim() || adding) return;
    setAdding(true);
    setFeedback(null);
    try {
      await onCreateTask({
        workflowId: '',
        title: newTitle.trim(),
        description: '',
        assignee: profile?.displayName || 'Me',
        department: workspace?.departments?.[0] || 'Operations',
        priority: 'medium',
        status: 'todo',
        dueDate: newDue,
        dependencies: [],
      });
      setNewTitle('');
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Could not add task.');
    } finally {
      setAdding(false);
    }
  };

  const handleToggleDone = async (task: TaskItem) => {
    const nextStatus: TaskStatus = task.status === 'completed' ? 'todo' : 'completed';
    try {
      await onUpdateTaskStatus(task, nextStatus);
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Could not update task.');
    }
  };

  const handleDropOnColumn = async (status: TaskStatus) => {
    if (!draggedId) return;
    const t = tasks.find((item) => item.id === draggedId);
    setDraggedId(null);
    if (!t || t.status === status) return;
    try {
      await onUpdateTaskStatus(t, status);
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Could not move task.');
    }
  };

  return (
    <div className="max-w-4xl mx-auto space-y-6 pb-14 pt-2">
      <header className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-semibold tracking-tight text-[#111111] dark:text-[#F5F5F5]">
            Tasks
          </h1>
          <p className="text-xs text-[#737373] mt-0.5">
            {filteredTasks.filter((t) => t.status !== 'completed').length} open ·{' '}
            {filteredTasks.filter((t) => t.status === 'completed').length} completed
          </p>
        </div>

        <div className="inline-flex items-center p-0.5 rounded-full bg-black/[0.04] dark:bg-white/[0.06]">
          <button
            type="button"
            onClick={() => setViewMode('list')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-medium transition-colors cursor-pointer ${
              viewMode === 'list'
                ? 'bg-white dark:bg-[#222222] text-[#111111] dark:text-white shadow-xs'
                : 'text-[#737373] hover:text-[#111111] dark:hover:text-white'
            }`}
          >
            <List className="w-3.5 h-3.5" />
            <span>List</span>
          </button>
          <button
            type="button"
            onClick={() => setViewMode('board')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-medium transition-colors cursor-pointer ${
              viewMode === 'board'
                ? 'bg-white dark:bg-[#222222] text-[#111111] dark:text-white shadow-xs'
                : 'text-[#737373] hover:text-[#111111] dark:hover:text-white'
            }`}
          >
            <Columns3 className="w-3.5 h-3.5" />
            <span>Board</span>
          </button>
        </div>
      </header>

      {/* Inline Add Task */}
      <form
        onSubmit={(e) => void handleInlineAdd(e)}
        className="flex flex-col sm:flex-row gap-2.5 text-xs"
      >
        <input
          type="text"
          value={newTitle}
          onChange={(e) => setNewTitle(e.target.value)}
          placeholder="Add a task..."
          className="flex-1 px-4 py-2.5 rounded-xl bg-black/[0.03] dark:bg-white/[0.04] text-sm text-[#111111] dark:text-[#F5F5F5] placeholder:text-[#737373] focus:outline-none focus:ring-2 focus:ring-black/20 dark:focus:ring-white/20"
        />
        <input
          type="date"
          value={newDue}
          onChange={(e) => setNewDue(e.target.value)}
          aria-label="Due date"
          className="sm:w-36 px-3 py-2.5 rounded-xl bg-black/[0.03] dark:bg-white/[0.04] text-[#111111] dark:text-[#F5F5F5] focus:outline-none"
        />
        <button
          type="submit"
          disabled={adding || !newTitle.trim()}
          className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-full bg-[#111111] dark:bg-white text-white dark:text-[#111111] font-semibold cursor-pointer disabled:opacity-40"
        >
          <Plus className="w-3.5 h-3.5" />
          <span>Add task</span>
        </button>
      </form>

      {feedback && (
        <div role="alert" className="px-4 py-2.5 rounded-xl bg-red-500/10 text-red-600 text-xs">
          {feedback}
        </div>
      )}

      {filteredTasks.length === 0 ? (
        <div className="py-14 text-center space-y-2">
          <p className="text-sm font-medium text-[#111111] dark:text-[#F5F5F5]">
            No tasks yet.
          </p>
          <p className="text-xs text-[#737373]">
            Type a task above and press Enter to add your first item.
          </p>
        </div>
      ) : viewMode === 'list' ? (
        <div className="space-y-8">
          {groupedByDate.map((group) => {
            if (group.items.length === 0) return null;
            return (
              <section key={group.id} className="space-y-2">
                <h2 className="text-xs font-medium uppercase tracking-wider text-[#737373]">
                  {group.label} ({group.items.length})
                </h2>
                <div className="divide-y divide-black/[0.06] dark:divide-white/[0.06]">
                  {group.items.map((t) => {
                    const done = t.status === 'completed';
                    return (
                      <div
                        key={t.id}
                        className="group py-3 px-2 flex items-center justify-between gap-3 hover:bg-black/[0.02] dark:hover:bg-white/[0.03] rounded-xl transition-colors"
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          <button
                            type="button"
                            onClick={() => void handleToggleDone(t)}
                            aria-label={done ? `Mark ${t.title} incomplete` : `Mark ${t.title} done`}
                            className={`w-5 h-5 rounded-full border flex items-center justify-center shrink-0 transition-colors cursor-pointer ${
                              done
                                ? 'bg-emerald-600 border-emerald-600 text-white'
                                : 'border-[#A3A3A3] dark:border-[#525252] hover:border-[#111111] dark:hover:border-white'
                            }`}
                          >
                            {done && <Check className="w-3 h-3" />}
                          </button>
                          <div className="min-w-0">
                            <div
                              className={`text-sm font-medium truncate ${
                                done ? 'line-through text-[#737373]' : 'text-[#111111] dark:text-[#F5F5F5]'
                              }`}
                            >
                              {t.title}
                            </div>
                            <div className="text-xs text-[#737373]">
                              {t.assignee}
                              {t.department ? ` · ${t.department}` : ''}
                            </div>
                          </div>
                        </div>

                        <div className="flex items-center gap-3 shrink-0">
                          {t.dueDate && (
                            <span className="text-xs text-[#737373]">{t.dueDate}</span>
                          )}
                          <button
                            type="button"
                            onClick={() => void onDeleteTask(t.id)}
                            aria-label={`Delete ${t.title}`}
                            className="p-1 text-[#737373] hover:text-red-600 opacity-0 group-hover:opacity-100 transition-opacity cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </section>
            );
          })}
        </div>
      ) : (
        <div className="overflow-x-auto pb-4 -mx-2 px-2">
          <div className="flex gap-4 min-w-max">
            {TASK_COLUMNS.map((col) => {
              const items = filteredTasks.filter((t) => t.status === col.id);
              return (
                <div
                  key={col.id}
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={() => void handleDropOnColumn(col.id)}
                  className="w-[230px] shrink-0 rounded-2xl bg-black/[0.025] dark:bg-white/[0.03] p-3 space-y-2.5"
                >
                  <div className="flex items-center justify-between px-1 text-xs font-medium text-[#737373]">
                    <span>{col.label}</span>
                    <span className="font-mono">{items.length}</span>
                  </div>
                  <div className="space-y-2 min-h-[120px]">
                    {items.map((t) => (
                      <div
                        key={t.id}
                        draggable
                        onDragStart={() => setDraggedId(t.id)}
                        className="p-3 rounded-xl bg-white dark:bg-[#161616] shadow-xs cursor-grab space-y-1"
                      >
                        <div className="text-xs font-medium text-[#111111] dark:text-[#F5F5F5]">
                          {t.title}
                        </div>
                        <div className="text-[11px] text-[#737373]">
                          {t.assignee} {t.dueDate ? `· ${t.dueDate}` : ''}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
};
