// A web address, email address or folder shown so the PI can copy it: a
// read-only box whose text is selected when it gets focus, so Ctrl+C copies
// it. The app does not open web pages by itself.

import { Field, TextInput } from '../../ui';

export function CopyText({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <Field label={label} hint={hint} className="appupdate-copy">
      <TextInput
        value={value}
        onChange={() => undefined}
        readOnly
        spellCheck={false}
        onFocus={(event) => event.currentTarget.select()}
        onClick={(event) => event.currentTarget.select()}
      />
    </Field>
  );
}
