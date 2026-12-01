// An organization and its people on the contact screens, drawn with React's
// real client renderer in the small test DOM against a test database.

import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { findByText, installTestDom, TestElement, textOf } from '../../app/testDom';
import { setDbForTests } from '../../lib/db';
import { createContact, type Contact } from '../../shared/contacts';
import { createTestDb } from '../../test/db';
import { ContactOrganisation } from './ContactList';
import { ContactScreen } from './ContactScreen';

let dom: ReturnType<typeof installTestDom>;
let container: TestElement;
let root: Root;
let firm: Contact;

beforeEach(async () => {
  dom = installTestDom();
  container = dom.win.document.createElement('div');
  dom.win.document.body.appendChild(container);
  root = createRoot(container as unknown as HTMLElement);
  await createTestDb();
  firm = await createContact({ kind: 'organisation', name: 'Marlow & Pierce LLP', isClient: true });
});

afterEach(async () => {
  await act(async () => root.unmount());
  dom.remove();
  setDbForTests(null);
});

async function settle() {
  for (let i = 0; i < 8; i += 1) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 2));
    });
  }
}

async function show(contactId: string | null, hash = '') {
  dom.win.setHash(hash);
  await act(async () => root.render(<ContactScreen contactId={contactId} />));
  await settle();
}

const radios = () =>
  container.descendants().filter((el) => el.localName === 'input' && (el as unknown as { type: string }).type === 'radio');

const headings = (tag: string) => container.descendants().filter((el) => el.localName === tag).map(textOf);

describe('an organization', () => {
  it('lists its people first, under "People at this organization", with "Add a person here"', async () => {
    const dana = await createContact({ kind: 'person', name: 'Dana Whitfield', organisationId: firm.id, role: 'Attorney' });
    await show(String(firm.id));
    expect(headings('h2')[0]).toBe('People at this organization');
    const person = findByText(container, 'a', 'Dana Whitfield')!;
    expect(person.getAttribute('href')).toBe(`#/contacts/${dana.id}`);
    const add = findByText(container, 'a', 'Add a person here')!;
    expect(add.getAttribute('href')).toBe(`#/contacts/new?organisation=${firm.id}`);
    // The list comes before the form with the organization's own details.
    const all = container.descendants();
    expect(all.indexOf(person)).toBeLessThan(all.findIndex((el) => el.localName === 'form'));
  });

  it('with no people yet, says what the list is for and offers "Add a person here"', async () => {
    await show(String(firm.id));
    const text = textOf(container);
    expect(text).toContain('No people yet');
    expect(text).toContain('The people who work here, such as its attorneys and paralegals, are listed here. Add the first one.');
    const adds = container.descendants().filter((el) => el.localName === 'a' && textOf(el) === 'Add a person here');
    expect(adds).toHaveLength(1);
    expect(adds[0].getAttribute('href')).toBe(`#/contacts/new?organisation=${firm.id}`);
  });
});

describe('a person', () => {
  it('shows their organization under their name, as a link to it', async () => {
    const dana = await createContact({ kind: 'person', name: 'Dana Whitfield', organisationId: firm.id });
    await show(String(dana.id));
    const meta = container.descendants().find((el) => (el.getAttribute('class') ?? '') === 'meta')!;
    expect(textOf(meta)).toBe('Person at Marlow & Pierce LLP');
    expect(findByText(meta, 'a', 'Marlow & Pierce LLP')!.getAttribute('href')).toBe(`#/contacts/${firm.id}`);
  });

  it('with no organization, is just a person', async () => {
    const ray = await createContact({ kind: 'person', name: 'Ray Castillo' });
    await show(String(ray.id));
    expect(textOf(container)).not.toContain('Person at');
    expect(textOf(container)).toContain('Person');
  });
});

describe('a new contact', () => {
  it('explains each kind in one line, and names what the organization is for', async () => {
    await show(null, '#/contacts/new');
    const text = textOf(container);
    expect(text).toContain('This contact is');
    expect(text).toContain('Organization they work for');
    // Each choice has its label and one line, which is read with it.
    const choices = radios().map((radio) => {
      const line = container.descendants().find((el) => el.getAttribute('id') === radio.getAttribute('aria-describedby'))!;
      return [textOf(radio.parentNode as TestElement), textOf(line)];
    });
    expect(choices).toEqual([
      ['A person', 'One individual, such as an attorney, a paralegal, a witness or a subject.'],
      ['An organization', 'A law firm, company or agency. The people who work there are listed on its page.'],
    ]);
  });

  it('started from "Add a person here" is a person already linked to the organization', async () => {
    await show(null, `#/contacts/new?organisation=${firm.id}`);
    const checked = radios().map((el) => (el as unknown as { checked: boolean }).checked);
    expect(checked).toEqual([true, false]);
    expect(textOf(container)).toContain('Marlow & Pierce LLP');
  });
});

describe('the contact list', () => {
  it('shows a person’s organization beside their name, as a link to it', async () => {
    const dana = await createContact({ kind: 'person', name: 'Dana Whitfield', organisationId: firm.id });
    await act(async () => root.render(<ContactOrganisation contact={dana} />));
    expect(findByText(container, 'a', 'Marlow & Pierce LLP')!.getAttribute('href')).toBe(`#/contacts/${firm.id}`);
    await act(async () => root.render(<ContactOrganisation contact={firm} />));
    expect(textOf(container)).toBe('');
  });
});
