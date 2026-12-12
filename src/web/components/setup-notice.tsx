import { workspaceText } from '../strings/workspace';
import type { Configuration } from '../../shared/contracts';
import { Notice } from '../design/ui';
export function SetupNotice({ configuration }: { configuration: Configuration }) {
  if (configuration.integrationsReady) return null;
  return <Notice kind="info">{workspaceText.appConnectionsAreUnavailableTryAgainLater}</Notice>;
}
