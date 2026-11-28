import { createElement } from 'react';

import type { FeatureModule } from '../../shared/feature';
import { BillingOverview } from './BillingOverview';
import { BillingTab } from './BillingTab';
import { InvoiceScreen } from './InvoiceScreen';
import './billing.css';

export const feature: FeatureModule = {
  id: 'billing',
  section: 'billing',
  nav: [{ label: 'Billing', path: '/billing', order: 40 }],
  routes: [
    { path: '/billing', render: () => createElement(BillingOverview) },
    {
      path: '/billing/invoices/:invoiceId',
      render: (params) => createElement(InvoiceScreen, { key: params.invoiceId, invoiceId: params.invoiceId }),
    },
  ],
  caseTabs: [
    { id: 'billing', label: 'Time & billing', order: 70, render: ({ record }) => createElement(BillingTab, { record }) },
  ],
};
