import { createElement } from 'react';

import type { FeatureModule } from '../../shared/feature';
import { DocumentsTab } from './DocumentsTab';
import './documents.css';

export { InvoiceDocument, ProofOfServiceDocument, SurveillanceLogDocument } from './buttons';
export { TEMPLATE_FILES, TEMPLATE_IDS, TEMPLATE_LABELS } from './templateFiles';
export { chooseTemplates, copyBuiltInTemplates, getTemplatesFolder, setTemplatesFolder, type TemplateChoice } from './templates';

export const feature: FeatureModule = {
  id: 'documents',
  section: 'documents',
  caseTabs: [
    { id: 'documents', label: 'Documents', order: 90, render: ({ record }) => createElement(DocumentsTab, { key: record.id, record }) },
  ],
};
