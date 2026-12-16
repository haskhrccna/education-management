import { corsOrigin } from '../config';

describe('corsOrigin', () => {
  it('keeps a bare origin as it is', () => {
    expect(corsOrigin('https://user.github.io')).toBe('https://user.github.io');
  });

  it('drops a trailing slash, which a browser Origin never has', () => {
    expect(corsOrigin('https://user.github.io/')).toBe('https://user.github.io');
  });

  it('drops a path, such as the repository folder of a GitHub Pages site', () => {
    expect(corsOrigin('https://user.github.io/education-management/')).toBe('https://user.github.io');
  });

  it('keeps a port', () => {
    expect(corsOrigin('http://localhost:8081/app')).toBe('http://localhost:8081');
  });

  it('passes through an empty or unparseable value', () => {
    expect(corsOrigin(undefined)).toBeUndefined();
    expect(corsOrigin('not a url')).toBe('not a url');
  });
});
