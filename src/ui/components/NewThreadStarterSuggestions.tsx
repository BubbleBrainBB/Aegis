import { BrandGithub, FileSearch, ListChecks, Sparkles } from './icons';

export type NewThreadStarterSuggestion = {
  id: 'review' | 'verify' | 'explore';
  icon: 'github' | 'review' | 'verify' | 'explore';
  title: string;
  description: string;
  prompt: string;
};

const STARTER_ICONS = {
  github: BrandGithub,
  review: FileSearch,
  verify: ListChecks,
  explore: Sparkles,
} as const;

export function buildNewThreadStarterSuggestions(projectName?: string): NewThreadStarterSuggestion[] {
  const project = projectName?.trim();
  if (project) {
    return [
      {
        id: 'review',
        icon: 'github',
        title: 'Review changes',
        description: `Inspect the current work in ${project}`,
        prompt: `Review the current changes in ${project}. Focus on correctness, regressions, and missing tests. Do not modify files yet; summarize your findings first.`,
      },
      {
        id: 'verify',
        icon: 'github',
        title: 'Run verification',
        description: 'Test, typecheck, and fix failures',
        prompt: 'Run the project’s available verification commands, including tests and type checking where configured. Fix any failures you find and summarize the changes.',
      },
      {
        id: 'explore',
        icon: 'github',
        title: 'Explore the project',
        description: `Get a guided tour of ${project}`,
        prompt: `Give me a guided tour of ${project}. Explain the architecture, main entry points, and the most important files, then suggest a good first task.`,
      },
    ];
  }

  return [
    {
      id: 'review',
      icon: 'review',
      title: 'Review an idea',
      description: 'Pressure-test a plan before building',
      prompt: 'Help me pressure-test an idea. Ask for the context you need, then identify assumptions, risks, and a small first step.',
    },
    {
      id: 'verify',
      icon: 'verify',
      title: 'Make a checklist',
      description: 'Turn a goal into actionable steps',
      prompt: 'Help me turn a goal into a clear, ordered checklist with concrete acceptance criteria and the smallest useful first milestone.',
    },
    {
      id: 'explore',
      icon: 'explore',
      title: 'Explore a topic',
      description: 'Get a clear, practical overview',
      prompt: 'Give me a clear, practical overview of a topic. Explain the core ideas, common tradeoffs, and a short learning path.',
    },
  ];
}

export function NewThreadStarterSuggestions({
  items,
  onSelect,
  disabled = false,
}: {
  items: NewThreadStarterSuggestion[];
  onSelect: (prompt: string) => void;
  disabled?: boolean;
}) {
  return (
    <section className="aegis-new-thread-starters no-drag" aria-label="Suggested tasks">
      <ul>
        {items.map((item) => {
          const Icon = STARTER_ICONS[item.icon];
          return (
            <li key={item.id}>
              <button
                type="button"
                data-new-thread-starter={item.id}
                disabled={disabled}
                aria-label={`${item.title}: ${item.description}`}
                onClick={() => onSelect(item.prompt)}
              >
                <Icon className="aegis-new-thread-starter-icon" size={16} stroke={1.7} aria-hidden="true" />
                <span className="aegis-new-thread-starter-copy">
                  <span className="aegis-new-thread-starter-title">{item.title}</span>
                  <span className="aegis-new-thread-starter-description">{item.description}</span>
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
