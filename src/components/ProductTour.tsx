import React, { useEffect, useState } from 'react';
import { ArrowLeft, ArrowRight, CheckCircle2, X } from 'lucide-react';
import { NavSection, WorkspaceRole } from '../types';

export interface TourStepDef {
  stepNumber: number;
  targetAttr: string;
  title: string;
  description: string;
  bullets: string[];
  navSection?: NavSection;
  requiresWrite?: boolean;
}

const ALL_TOUR_STEPS: TourStepDef[] = [
  {
    stepNumber: 1,
    targetAttr: 'nav',
    title: 'Navigate your workspace',
    description: 'Jump between workflows, tasks, docs, and approvals from the left sidebar.',
    bullets: [
      'Switch between Personal and Organization workspaces anytime',
      'Track Overview, AI Command Center, and Analytics in one place',
    ],
    navSection: 'overview',
  },
  {
    stepNumber: 2,
    targetAttr: 'nav-command_center',
    title: 'AI Command Center',
    description: 'Speak or type what you need done—turn plain instructions into structured work.',
    bullets: [
      'Use voice input or type directly to draft workflows and tasks',
      'Ask questions grounded in your uploaded playbooks',
      'Pause, stop, or interrupt responses whenever you want',
    ],
    navSection: 'command_center',
  },
  {
    stepNumber: 3,
    targetAttr: 'create-workflow',
    title: 'Create workflows',
    description: 'Build repeatable processes with structured steps, owners, and due dates.',
    bullets: [
      'Set priority levels, assigned teams, and target due dates',
      'Define ordered steps to keep every run consistent',
    ],
    requiresWrite: true,
  },
  {
    stepNumber: 4,
    targetAttr: 'nav-tasks',
    title: 'Manage tasks',
    description: 'Keep every action item organized from backlog through completion.',
    bullets: [
      'Track tasks across Backlog, To Do, In Progress, and Done',
      'Set assignees, priorities, due dates, and dependencies',
    ],
  },
  {
    stepNumber: 5,
    targetAttr: 'nav-knowledge_base',
    title: 'Knowledge Base',
    description: 'Upload your SOPs and runbooks so answers stay grounded in your own docs.',
    bullets: [
      'Supports PDF, DOCX, TXT, and Markdown files',
      'Files stay strictly scoped to the active workspace',
    ],
  },
  {
    stepNumber: 6,
    targetAttr: 'nav-approvals',
    title: 'Approvals Queue',
    description: 'High-impact actions pause here for human sign-off before anything runs.',
    bullets: [
      'Inspect target actions, payloads, and risk level first',
      'Approve or reject with a full, exportable audit trail',
    ],
  },
  {
    stepNumber: 7,
    targetAttr: 'nav-settings',
    title: 'Workspace & Settings',
    description: 'Control your profile, theme, voice options, security, and team permissions.',
    bullets: [
      'Update password, active sessions, and notification preferences',
      'Export CSV, JSON, or TXT audit logs anytime',
    ],
  },
  {
    stepNumber: 8,
    targetAttr: 'finish',
    title: "You're all set.",
    description: 'Your workspace is ready. You can replay this tour anytime from Settings.',
    bullets: [
      'Start with a new workflow or open the AI Command Center',
      'Upload a runbook to your Knowledge Base when ready',
    ],
  },
];

interface ProductTourProps {
  open: boolean;
  currentStep: number;
  role?: WorkspaceRole;
  onStepChange: (step: number) => void;
  onFinish: () => void;
  onClose: () => void;
}

export const ProductTour: React.FC<ProductTourProps> = ({
  open,
  currentStep,
  role = 'Owner',
  onStepChange,
  onFinish,
  onClose,
}) => {
  const [rect, setRect] = useState<DOMRect | null>(null);

  const steps = ALL_TOUR_STEPS.filter((s) => !(s.requiresWrite && role === 'Viewer'));
  const activeIdx = Math.min(Math.max(0, currentStep - 1), steps.length - 1);
  const step = steps[activeIdx];

  useEffect(() => {
    if (!open || !step) return;
    if (step.targetAttr === 'finish') {
      setRect(null);
      return;
    }

    const updateRect = () => {
      const el = document.querySelector(`[data-tour="${step.targetAttr}"]`);
      if (el) {
        const r = el.getBoundingClientRect();
        if (r.width > 0 && r.height > 0) {
          el.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
          setRect(r);
          return;
        }
      }
      setRect(null);
    };

    updateRect();
    window.addEventListener('resize', updateRect);
    return () => window.removeEventListener('resize', updateRect);
  }, [open, step]);

  if (!open || !step) return null;

  const isLast = activeIdx === steps.length - 1;
  const isFirst = activeIdx === 0;

  // Position tooltip near highlighted element on desktop, or centered on mobile/fallback
  const tooltipStyle: React.CSSProperties = rect
    ? {
        position: 'fixed',
        top: Math.min(window.innerHeight - 310, Math.max(16, rect.bottom + 12)),
        left: Math.min(window.innerWidth - 360, Math.max(16, rect.left)),
        zIndex: 70,
      }
    : {
        position: 'fixed',
        top: '50%',
        left: '50%',
        transform: 'translate(-50%, -50%)',
        zIndex: 70,
      };

  return (
    <div className="fixed inset-0 z-60 pointer-events-auto">
      {/* Backdrop */}
      <div className="fixed inset-0 bg-black/60 backdrop-blur-[1px]" onClick={onClose} />

      {/* Highlight Ring around target element */}
      {rect && (
        <div
          style={{
            position: 'fixed',
            top: rect.top - 4,
            left: rect.left - 4,
            width: rect.width + 8,
            height: rect.height + 8,
            zIndex: 65,
          }}
          className="rounded-xl ring-2 ring-[#111111] dark:ring-white bg-white/10 pointer-events-none transition-all duration-200"
        />
      )}

      {/* Tooltip Card */}
      <div
        style={tooltipStyle}
        className="w-[360px] max-w-[calc(100vw-2rem)] bg-white dark:bg-[#121212] border border-[#E5E5E5] dark:border-[#262626] rounded-[15px] p-5 shadow-2xl space-y-4"
      >
        <div className="space-y-2.5">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-mono font-semibold text-[#737373] dark:text-[#A3A3A3]">
              Step {activeIdx + 1} of {steps.length}
            </span>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close tour"
              className="p-1 rounded-lg text-[#737373] hover:text-[#111111] dark:hover:text-white cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
          <div className="h-1 w-full rounded-full bg-[#F0F0F0] dark:bg-[#222222] overflow-hidden">
            <div
              className="h-full bg-[#111111] dark:bg-white transition-all duration-300"
              style={{ width: `${((activeIdx + 1) / steps.length) * 100}%` }}
            />
          </div>
        </div>

        <div>
          <h3 className="font-display text-base font-bold text-[#111111] dark:text-white flex items-center gap-2">
            {isLast && <CheckCircle2 className="w-4 h-4 text-[#111111] dark:text-white shrink-0" />}
            <span>{step.title}</span>
          </h3>
          <p className="text-xs text-[#525252] dark:text-[#D4D4D4] mt-1.5 leading-relaxed">
            {step.description}
          </p>
        </div>

        <ul className="space-y-1.5 text-[11px] text-[#737373] dark:text-[#A3A3A3]">
          {step.bullets.map((b, i) => (
            <li key={i} className="flex items-start gap-2">
              <span className="w-1.5 h-1.5 rounded-full bg-[#111111] dark:bg-white mt-1.5 shrink-0" />
              <span>{b}</span>
            </li>
          ))}
        </ul>

        <div className="pt-3 border-t border-[#E5E5E5] dark:border-[#262626] flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={onFinish}
            className="text-[11px] font-medium text-[#737373] hover:text-[#111111] dark:hover:text-white cursor-pointer"
          >
            Skip tour
          </button>

          <div className="flex items-center gap-2">
            {!isFirst && (
              <button
                type="button"
                onClick={() => onStepChange(activeIdx)}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-[#E5E5E5] dark:border-[#333333] text-xs font-semibold text-[#404040] dark:text-[#E5E5E5] hover:bg-[#FAFAFA] dark:hover:bg-[#1A1A1A] cursor-pointer"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                <span>Back</span>
              </button>
            )}
            {isLast ? (
              <button
                type="button"
                onClick={onFinish}
                className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-lg bg-[#111111] hover:bg-[#262626] dark:bg-white dark:hover:bg-[#E5E5E5] text-white dark:text-[#111111] text-xs font-semibold cursor-pointer"
              >
                <span>Finish</span>
                <CheckCircle2 className="w-3.5 h-3.5" />
              </button>
            ) : (
              <button
                type="button"
                onClick={() => onStepChange(activeIdx + 2)}
                className="inline-flex items-center gap-1 px-4 py-1.5 rounded-lg bg-[#111111] hover:bg-[#262626] dark:bg-white dark:hover:bg-[#E5E5E5] text-white dark:text-[#111111] text-xs font-semibold cursor-pointer"
              >
                <span>Next</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
