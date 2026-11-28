// What is still needed for a proof of service, as a short checklist, each
// item saying where it is filled in. Built from the same list of gaps as the
// summary's text, so the two never disagree.

import type { ServiceStatus } from './rules';
import type { SummaryGap } from './summary';

/** What an item's button or link does. */
export type ChecklistAction =
  | { kind: 'link'; to: string; label: string }
  | { kind: 'editJob'; label: string }
  | { kind: 'recordService'; label: string }
  | { kind: 'editAttempt'; attemptNumber: number; label: string };

export interface ChecklistItem {
  key: string;
  text: string;
  /** Where to fill it in, or `null` when there is no single place (the hint in `text` says what to do). */
  action: ChecklistAction | null;
}

/** The case's Overview, with its "Edit" dialog open. */
export const caseDetailsPath = (caseId: number) => `/cases/${caseId}/overview?edit=details`;
/** The business details in Settings, where the server's name and license number are. */
export const BUSINESS_SETTINGS_PATH = '/settings?section=business';

/** `a`, `a and b`, `a, b and c`. */
function list(words: string[]): string {
  if (words.length <= 1) return words.join('');
  return `${words.slice(0, -1).join(', ')} and ${words[words.length - 1]}`;
}

const lowerFirst = (text: string) => text.charAt(0).toLowerCase() + text.slice(1);

/**
 * The checklist for a job. While a job is open, the facts that only exist
 * once it is served are one item, "Record service"; they are not listed
 * one by one, because nothing is wrong. Once a job is closed, every missing
 * fact is listed.
 */
export function proofChecklist(gaps: readonly SummaryGap[], job: { caseId: number; status: ServiceStatus }): ChecklistItem[] {
  const items: ChecklistItem[] = [];
  const of = (place: SummaryGap['place']) => gaps.filter((gap) => gap.place === place);

  const caseGaps = of('case');
  if (caseGaps.length > 0) {
    const names = caseGaps.map((gap) => (gap.name === 'Case title' ? 'title' : lowerFirst(gap.name)));
    items.push({
      key: 'case',
      text: `The case’s ${list(names)}`,
      action: { kind: 'link', to: caseDetailsPath(job.caseId), label: caseGaps.length === 1 ? 'Add it to the case' : 'Add them to the case' },
    });
  }

  for (const gap of of('job')) {
    const text = gap.name === 'The documents served' ? 'The documents to serve' : gap.name;
    items.push({ key: `job-${gap.name}`, text, action: { kind: 'editJob', label: 'Edit job' } });
  }

  const serviceGaps = of('service');
  if (job.status === 'open' && serviceGaps.length > 0) {
    items.push({
      key: 'service',
      text: 'Who was served, when, where and how',
      action: { kind: 'recordService', label: 'Record service' },
    });
  } else if (serviceGaps.length > 0) {
    items.push({
      key: 'service',
      text: `Service details: ${list(serviceGaps.map((gap, n) => (n === 0 ? gap.name : lowerFirst(gap.name))))}`,
      action: { kind: 'recordService', label: 'Edit service details' },
    });
  }

  for (const gap of of('outcome')) {
    items.push({
      key: `outcome-${gap.name}`,
      text: `${gap.name}. To add them, reopen the job and mark it as not served again.`,
      action: null,
    });
  }

  for (const gap of of('attempt')) {
    const number = gap.attemptNumber ?? 0;
    items.push({
      key: `attempt-${number}`,
      text: `The address of attempt ${number}`,
      action: { kind: 'editAttempt', attemptNumber: number, label: `Edit attempt ${number}` },
    });
  }

  const settingsGaps = of('settings');
  if (settingsGaps.length > 0) {
    const name = settingsGaps.some((gap) => gap.name.startsWith('Server’s name'));
    const license = settingsGaps.some((gap) => gap.name.startsWith('Server’s license'));
    const what = name && license ? 'Your name and license number' : name ? 'Your name' : 'Your license number';
    items.push({
      key: 'settings',
      text: `${what}, as the server`,
      action: { kind: 'link', to: BUSINESS_SETTINGS_PATH, label: 'Add in Settings' },
    });
  }

  return items;
}
