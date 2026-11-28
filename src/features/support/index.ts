// Support: the support file the PI can choose to give to whoever helps them,
// and the log folder, and "Report a problem". It adds no screen of its own:
// Settings shows `SupportSection`, and the error screens show
// `SupportFileButton` and `ReportProblemButton`.
//
// The log itself is src/lib/log.ts; what may be logged is in AGENTS.md.

import type { FeatureModule } from '../../shared/feature';
import './support.css';

export { ReportProblemButton } from './ReportProblem';
export { SupportFileButton } from './SupportFile';
export { SupportSection } from './SupportSection';

export const feature: FeatureModule = { id: 'support' };
