import type { ReactNode } from 'react';

import { CaseServicesField, CaseTypeField } from '../../shared/CaseKindFields';
import type { CaseService, CaseType } from '../../shared/cases';
import { ContactPicker } from '../../shared/ContactPicker';
import { DateInput, Field, FieldRow, TextArea, TextInput } from '../../ui';

/** The details of a case that the PI can type, as the forms hold them. */
export interface CaseDetailsValues {
  caseType: CaseType;
  services: CaseService[];
  clientContactId: number | null;
  clientReference: string;
  jurisState: string;
  jurisCounty: string;
  jurisCourt: string;
  courtCaseNumber: string;
  /** `YYYY-MM-DD` or empty. */
  dueDate: string;
}

export const emptyCaseDetails: CaseDetailsValues = {
  caseType: 'not_set',
  services: [],
  clientContactId: null,
  clientReference: '',
  jurisState: '',
  jurisCounty: '',
  jurisCourt: '',
  courtCaseNumber: '',
  dueDate: '',
};

interface Props {
  values: CaseDetailsValues;
  onChange: (values: CaseDetailsValues) => void;
  disabled?: boolean;
  /** Free text from test build 0.1.0, shown as a reminder while the new fields are empty. */
  legacyClient?: string;
  legacyJurisdiction?: string;
  /** Extra fields (status, summary) placed after the type. */
  children?: ReactNode;
}

/** The fields the new-case form and the edit dialog share. */
export function CaseDetailsFields({ values, onChange, disabled, legacyClient = '', legacyJurisdiction = '', children }: Props) {
  const set = <K extends keyof CaseDetailsValues>(key: K, value: CaseDetailsValues[K]) => onChange({ ...values, [key]: value });
  const jurisdictionEmpty = values.jurisState === '' && values.jurisCounty === '' && values.jurisCourt === '';

  return (
    <>
      <FieldRow>
        <CaseTypeField value={values.caseType} onChange={(value) => set('caseType', value)} disabled={disabled} />
        {children}
      </FieldRow>
      <CaseServicesField value={values.services} onChange={(value) => set('services', value)} disabled={disabled} />

      <ContactPicker
        label="Client"
        value={values.clientContactId}
        onChange={(contact) => set('clientContactId', contact?.id ?? null)}
        clientsOnly
        allowCreate
        disabled={disabled}
        hint={
          values.clientContactId === null && legacyClient !== ''
            ? `Earlier entry: ${legacyClient}. Choose a client to replace it.`
            : 'The attorney or firm that asked for the work.'
        }
      />
      <Field label="Client reference" hint="The client’s own file or matter number.">
        <TextInput value={values.clientReference} onChange={(value) => set('clientReference', value)} maxLength={100} disabled={disabled} />
      </Field>

      <FieldRow>
        <Field label="State">
          <TextInput value={values.jurisState} onChange={(value) => set('jurisState', value)} maxLength={100} disabled={disabled} />
        </Field>
        <Field label="County">
          <TextInput value={values.jurisCounty} onChange={(value) => set('jurisCounty', value)} maxLength={100} disabled={disabled} />
        </Field>
      </FieldRow>
      <Field
        label="Court"
        hint={jurisdictionEmpty && legacyJurisdiction !== '' ? `Earlier jurisdiction entry: ${legacyJurisdiction}. Fill in the fields above to replace it.` : undefined}
      >
        <TextInput value={values.jurisCourt} onChange={(value) => set('jurisCourt', value)} maxLength={200} disabled={disabled} />
      </Field>

      <FieldRow>
        <Field label="Court case number">
          <TextInput value={values.courtCaseNumber} onChange={(value) => set('courtCaseNumber', value)} maxLength={100} disabled={disabled} />
        </Field>
        <Field label="Due date">
          <DateInput value={values.dueDate} onChange={(value) => set('dueDate', value)} disabled={disabled} />
        </Field>
      </FieldRow>
    </>
  );
}

/** The case summary box, the same on the new-case form, Add an existing case and the edit dialog. */
export function CaseSummaryField({ value, onChange, disabled }: { value: string; onChange: (value: string) => void; disabled?: boolean }) {
  return (
    <Field label="Summary" hint="A few lines about what the case is and what was asked.">
      <TextArea value={value} onChange={onChange} rows={5} maxLength={5000} disabled={disabled} />
    </Field>
  );
}
