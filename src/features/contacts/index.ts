import { createElement } from 'react';

import type { FeatureModule } from '../../shared/feature';
import { ContactList } from './ContactList';
import { ContactScreen } from './ContactScreen';
import { PeopleTab } from './PeopleTab';
import './contacts.css';

export const feature: FeatureModule = {
  id: 'contacts',
  nav: [{ label: 'Contacts', path: '/contacts', order: 20 }],
  routes: [
    { path: '/contacts', render: () => createElement(ContactList) },
    { path: '/contacts/new', render: () => createElement(ContactScreen, { contactId: null }) },
    { path: '/contacts/:id', render: (params) => createElement(ContactScreen, { contactId: params.id }) },
  ],
  caseTabs: [{ id: 'people', label: 'People', order: 15, render: ({ record }) => createElement(PeopleTab, { record }) }],
};
