// The people on a case, offered as one-click recipients for a new service job.

import { RELATIONSHIP_LABELS, type CaseContact } from '../contacts/repo';

/** One person on the case, offered as a recipient, with every way they are involved. */
export interface CasePerson {
  contactId: number;
  name: string;
  involvement: string;
}

/** The case's people, one entry per contact, in name order. */
export function casePeople(links: readonly CaseContact[]): CasePerson[] {
  const people = new Map<number, { name: string; roles: string[] }>();
  for (const link of links) {
    const person = people.get(link.contactId) ?? { name: link.contactName, roles: [] };
    const role = RELATIONSHIP_LABELS[link.relationship] ?? 'Other';
    if (!person.roles.includes(role)) person.roles.push(role);
    people.set(link.contactId, person);
  }
  return [...people].map(([contactId, person]) => ({ contactId, name: person.name, involvement: person.roles.join(', ') }));
}
