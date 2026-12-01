// Forms that ask for something belonging to another section leave that box
// out while the section is off. Drawn as markup, as a dialog first opens.

import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it } from 'vitest';

import { EvidenceDialog } from '../features/evidence/EvidenceDialog';
import { JobDialog } from '../features/service/JobDialog';
import { SectionSwitches } from '../features/settings';
import { setSectionsOffForTests } from '../lib/sections';
import { Switch } from '../ui';

afterEach(() => setSectionsOffForTests([]));

const noop = () => undefined;

describe('the service job form', () => {
  it('asks for the flat fee only while Billing is on', () => {
    expect(renderToStaticMarkup(<JobDialog open caseId={1} onClose={noop} onSaved={noop} />)).toContain('Flat fee');
    setSectionsOffForTests(['billing']);
    const html = renderToStaticMarkup(<JobDialog open caseId={1} onClose={noop} onSaved={noop} />);
    expect(html).not.toContain('Flat fee');
    expect(html).toContain('Serve by');
  });
});

describe('the evidence form', () => {
  it('offers a link to a surveillance session only while Surveillance is on', () => {
    expect(renderToStaticMarkup(<EvidenceDialog open caseId={1} item={null} onClose={noop} onSaved={noop} />)).toContain('Surveillance session');
    setSectionsOffForTests(['surveillance']);
    const html = renderToStaticMarkup(<EvidenceDialog open caseId={1} item={null} onClose={noop} onSaved={noop} />);
    expect(html).not.toContain('Surveillance session');
    expect(html).toContain('Location');
  });
});

describe('Switch', () => {
  it('is a real, labelled checkbox with the switch role, saying On or Off', () => {
    const on = renderToStaticMarkup(<Switch label="Billing" hint="Time and invoices." checked onChange={noop} />);
    expect(on).toMatch(/<label class="switch-label" for="([^"]+)">/);
    const id = /for="([^"]+)"/.exec(on)![1];
    expect(on).toContain(`id="${id}"`);
    expect(on).toContain('type="checkbox"');
    expect(on).toContain('role="switch"');
    expect(on).toContain('checked=""');
    expect(on).toContain(`aria-describedby="${id}-hint"`);
    expect(on).toContain(`aria-labelledby="${id}-name"`);
    expect(on).toContain('>On<');
    const off = renderToStaticMarkup(<Switch label="Billing" checked={false} onChange={noop} />);
    expect(off).not.toContain('checked=""');
    expect(off).not.toContain('aria-describedby');
    expect(off).toContain('>Off<');
  });
});

describe('the section switches', () => {
  it('show one switch per section, each as it is now', () => {
    setSectionsOffForTests(['billing', 'export']);
    const html = renderToStaticMarkup(<SectionSwitches />);
    const switches = html.split('role="switch"').length - 1;
    expect(switches).toBe(8);
    const names = [...html.matchAll(/<span id="[^"]+" class="switch-name">([^<]+)<\/span>/g)].map((match) => match[1]);
    expect(names).toEqual(['Service of process', 'Surveillance', 'Evidence', 'Emails', 'Billing', 'Client updates', 'Documents', 'Export']);
    expect(html.split('checked=""').length - 1).toBe(6);
  });
});
