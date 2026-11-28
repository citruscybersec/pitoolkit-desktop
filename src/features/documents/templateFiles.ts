// The four documents and the file name of each one's template.

export const TEMPLATE_IDS = ['invoice', 'proof-of-service', 'investigation-report', 'surveillance-log'] as const;
export type TemplateId = (typeof TEMPLATE_IDS)[number];

/**
 * The template's file name, both in templates/ and in the PI's own templates
 * folder: a file there with this name is used instead of the built-in one.
 */
export const TEMPLATE_FILES: Record<TemplateId, string> = {
  invoice: 'invoice.docx',
  'proof-of-service': 'proof-of-service.docx',
  'investigation-report': 'investigation-report.docx',
  'surveillance-log': 'surveillance-log.docx',
};

export const TEMPLATE_LABELS: Record<TemplateId, string> = {
  invoice: 'Invoice',
  'proof-of-service': 'Proof of service',
  'investigation-report': 'Investigation report',
  'surveillance-log': 'Surveillance log',
};
