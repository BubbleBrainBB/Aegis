// Concrete roles selected by the chat, after it interprets the user's whole
// message. A provider mention by itself never dispatches work.
import { z } from 'zod';
import type { AgentStep, Member, WorkflowSpec } from '../../../workflow-engine/spec/workflow-spec';
import { declarationFor } from './member-configs';
import { DEFAULT_LIMITS } from '../../../workflow-engine/limits';

const participant = z.object({
  agent: z
    .string()
    .trim()
    .min(1)
    .describe('Exact provider ID, or current for the originating chat when it is the writer.'),
  focus: z.string().trim().min(1).optional(),
  model: z.string().trim().min(1).optional(),
  effort: z.string().trim().min(1).optional(),
});

export const assignmentSchema = z.object({
  kind: z.enum(['review', 'review-fix', 'implement-review', 'parallel-investigation', 'sequential-investigation']),
  members: z
    .array(participant)
    .min(1)
    .max(DEFAULT_LIMITS.maxMembers)
    .describe('Explicitly assigned reviewers or investigators, in the requested order.'),
  writer: participant
    .optional()
    .describe('Only for review-fix or implement-review. Use current when the user says you.'),
  repairRounds: z
    .number()
    .int()
    .min(0)
    .max(DEFAULT_LIMITS.maxRepairRounds)
    .optional()
    .describe('Only for a requested fix and re-review cycle.'),
});
export type ChatAssignment = z.infer<typeof assignmentSchema>;

export function assignmentSpec(input: ChatAssignment): WorkflowSpec {
  const investigation = input.kind.endsWith('-investigation');
  const writes = input.kind === 'review-fix' || input.kind === 'implement-review';
  if (writes !== Boolean(input.writer))
    throw new Error(
      'Choose exactly one writer for implementation or fixes. Read-only assignments cannot have a writer.',
    );
  if (!writes && input.repairRounds !== undefined) throw new Error('Read-only assignments cannot have repair rounds.');
  const role = investigation ? 'advisor' : 'reviewer';
  const readers: Member[] = input.members.map((member, index) => ({
    ...member,
    agent: member.agent.toLowerCase(),
    key: role + '-' + (index + 1),
    role,
    source: 'user',
  }));
  const members = [...readers];
  let steps: WorkflowSpec['steps'];
  let description: string;
  if (input.writer) {
    members.unshift({
      ...input.writer,
      agent: input.writer.agent.toLowerCase(),
      key: 'writer',
      role: 'implementer',
      source: 'user',
    });
    const rounds = input.repairRounds ?? (input.kind === 'review-fix' ? 2 : 0);
    steps = [
      {
        id: 'work',
        kind: 'reviewLoop',
        implementer: 'writer',
        reviewers: readers.map((r) => r.key),
        task: [{ goal: true }],
        checks: [],
        start: input.kind === 'review-fix' ? 'review' : 'implement',
        maxRepairRounds: rounds,
      },
    ];
    description =
      input.kind === 'review-fix'
        ? 'Review existing changes, fix findings and review again'
        : 'Implement the requested change, then review it';
    if (rounds) description += ' · up to ' + rounds + ' repair rounds';
  } else {
    const sequential = input.kind === 'sequential-investigation';
    const tasks: AgentStep[] = readers.map((reader, index) => ({
      id: 'step-' + (index + 1),
      kind: 'agent',
      member: reader.key,
      phase: investigation ? 'investigate' : 'review',
      workspace: 'snapshot',
      output: investigation ? 'notes' : 'review',
      task: [
        { goal: true },
        ...(reader.focus ? [{ text: reader.focus }] : []),
        ...(sequential && index ? [{ from: { step: 'step-' + index } }] : []),
      ],
    }));
    steps = sequential || tasks.length === 1 ? tasks : [{ id: 'parallel', kind: 'parallel', steps: tasks }];
    description = investigation
      ? sequential
        ? 'Investigate in the requested order'
        : 'Investigate independently'
      : 'Review the current changes';
  }
  return {
    schemaVersion: 1,
    name: description.split(' · ')[0],
    description,
    members,
    steps,
    unsupported: [],
    assumptions: [],
    acceptance: investigation
      ? []
      : readers.map((r) => ({
          id: r.key + '-approves',
          description: (declarationFor(r.agent)?.label ?? r.agent) + ' approves',
          verify: { kind: 'review', member: r.key },
          source: 'user',
        })),
  };
}
