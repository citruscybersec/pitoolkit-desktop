// The case type and the services provided, as every form that makes or
// edits a case offers them: the new-case form, Add an existing case, the
// edit dialog and starting a case from an email.

import { CASE_SERVICE_LABELS, CASE_SERVICES, CASE_TYPE_LABELS, CASE_TYPES, type CaseService, type CaseType } from './cases';
import { ChoiceList } from './ChoiceList';
import { Field, More, Select } from '../ui';

const TYPE_OPTIONS = CASE_TYPES.map((value) => ({ value, label: CASE_TYPE_LABELS[value] }));
const SERVICE_OPTIONS = CASE_SERVICES.map((value) => ({ value, label: CASE_SERVICE_LABELS[value] }));

export function CaseTypeField({ value, onChange, disabled }: { value: CaseType; onChange: (value: CaseType) => void; disabled?: boolean }) {
  return (
    <Field label="Case type" hint="The kind of matter.">
      <Select value={value} onChange={(next) => onChange(next as CaseType)} options={TYPE_OPTIONS} disabled={disabled} />
    </Field>
  );
}

export function CaseServicesField({
  value,
  onChange,
  disabled,
}: {
  value: readonly CaseService[];
  onChange: (value: CaseService[]) => void;
  disabled?: boolean;
}) {
  return (
    <ChoiceList
      legend="Services provided"
      options={SERVICE_OPTIONS}
      value={value}
      onChange={onChange}
      disabled={disabled}
      hint={
        <>
          Tick all that apply.
          <More label="More about services provided">
            They help you find cases on the Cases list. They do not change what goes on an invoice: that is the time,
            expenses and fees you record.
          </More>
        </>
      }
    />
  );
}
