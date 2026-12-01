import { describe, expect, it } from 'vitest';

import { openWebAddress, webAddressFor } from './web';

describe('webAddressFor', () => {
  it('opens http and https addresses as typed', () => {
    expect(webAddressFor('https://www.example.com/records?id=4&x=1')).toBe('https://www.example.com/records?id=4&x=1');
    expect(webAddressFor('  http://example.com  ')).toBe('http://example.com');
    expect(webAddressFor('HTTPS://Example.com')).toBe('HTTPS://Example.com');
  });

  it('puts https:// in front of a bare name', () => {
    expect(webAddressFor('www.example.com')).toBe('https://www.example.com');
    expect(webAddressFor('records.example.com/search')).toBe('https://records.example.com/search');
    expect(webAddressFor('example.com:8443/portal')).toBe('https://example.com:8443/portal');
  });

  it('refuses anything that is not a web address', () => {
    for (const typed of [
      '',
      'not a site',
      'localhost',
      'file:///C:/Windows/System32/calc.exe',
      'C:\\Windows\\notepad.exe',
      '\\\\server\\share',
      'mailto:dana@example.com',
      'javascript:alert(1)',
      'ms-settings:privacy',
      'https://exa mple.com',
      'https://example.com/"onclick',
      'https://',
      'https://dana:secret@example.com',
      `https://example.com/${'a'.repeat(2100)}`,
    ]) {
      expect(webAddressFor(typed), typed).toBeNull();
    }
  });
});

describe('openWebAddress', () => {
  it('refuses what is not a web address, and in preview opens nothing', async () => {
    await expect(openWebAddress('file:///C:/x')).rejects.toThrow('This is not a web address, so it was not opened.');
    await expect(openWebAddress('www.example.com')).resolves.toBe('preview');
  });
});
