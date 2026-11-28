import { describe, expect, it } from 'vitest';

import { compareRoutePatterns, hrefFor, matchPath, parseHash, placeOf } from './router';

describe('matchPath', () => {
  it('matches fixed paths exactly', () => {
    expect(matchPath('/cases', '/cases')).toEqual({});
    expect(matchPath('/cases', '/cases/')).toEqual({});
    expect(matchPath('/cases', '/contacts')).toBeNull();
    expect(matchPath('/cases', '/cases/1')).toBeNull();
    expect(matchPath('/', '/')).toEqual({});
  });

  it('reads parameters and decodes them', () => {
    expect(matchPath('/cases/:caseId/:tabId', '/cases/12/files')).toEqual({ caseId: '12', tabId: 'files' });
    expect(matchPath('/contacts/:id', '/contacts/a%20b')).toEqual({ id: 'a b' });
    expect(matchPath('/cases/:caseId/:tabId', '/cases/12')).toBeNull();
  });

  it('ignores a query and refuses a badly encoded parameter', () => {
    expect(matchPath('/cases', '/cases?status=closed')).toEqual({});
    expect(matchPath('/contacts/:id', '/contacts/%E0%A4%A')).toBeNull();
  });
});

describe('parseHash', () => {
  it('splits path and query', () => {
    const route = parseHash('#/cases?status=closed&search=a%20b');
    expect(route.path).toBe('/cases');
    expect(route.query.get('status')).toBe('closed');
    expect(route.query.get('search')).toBe('a b');
  });

  it('treats an empty hash as the start page', () => {
    expect(parseHash('').path).toBe('/');
    expect(parseHash('#').path).toBe('/');
    expect(parseHash('#cases').path).toBe('/cases');
  });
});

describe('compareRoutePatterns', () => {
  it('puts a fixed segment before a parameter in the same place', () => {
    const sorted = ['/a/:id', '/a/new', '/:x/new', '/a/:id/edit'].sort(compareRoutePatterns);
    expect(sorted.indexOf('/a/new')).toBeLessThan(sorted.indexOf('/a/:id'));
    expect(sorted.indexOf('/a/new')).toBeLessThan(sorted.indexOf('/:x/new'));
  });
});

describe('hrefFor', () => {
  it('builds a hash link', () => {
    expect(hrefFor('/cases/1/files')).toBe('#/cases/1/files');
    expect(hrefFor('cases')).toBe('#/cases');
  });
});

describe('placeOf', () => {
  it('keeps the path and query that make a place', () => {
    expect(placeOf('#/cases/12/people')).toBe('/cases/12/people');
    expect(placeOf('#/cases?status=closed')).toBe('/cases?status=closed');
    expect(placeOf('')).toBe('/');
  });
});
