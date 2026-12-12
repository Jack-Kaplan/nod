import { injection, injectValue } from '../lib/view';
import type { AttachmentTrigger, ImagePreview } from './attachment-images';
interface ArtifactDrawerControls {
  selectedId: string | null;
  open(id: string, trigger?: AttachmentTrigger, source?: 'drafts'): void;
  setDrafts(items: ImagePreview[]): void;
}
export const ArtifactDrawerContext = injection<ArtifactDrawerControls>({
  selectedId: null,
  open: () => {},
  setDrafts: () => {},
});
export const useArtifactDrawer = () => injectValue(ArtifactDrawerContext);
