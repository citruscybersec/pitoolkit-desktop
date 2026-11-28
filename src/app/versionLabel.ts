/** The last line of the sidebar: "Test build 0.3.0-test.8" for a test build, otherwise "Version 0.3.0". */
export function versionLabel(version: string): string {
  return version.includes('-test.') ? `Test build ${version}` : `Version ${version}`;
}
