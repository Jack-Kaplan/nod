import { commonText } from '../strings/common';
import { mediaText } from '../strings/media';
import { Download } from '../design/icons';
import { ownedArtifactUrl } from '../lib/attachment-url';
import type { ImagePreview } from './attachment-images';
import { FileGlyph } from './attachment-glyph';
import { Button, Skeleton } from '../design/ui';
export function PreviewUnavailable({
  item,
  message = commonText.previewUnavailable,
}: {
  item: ImagePreview;
  message?: string;
}) {
  return (
    <div class="artifact-empty" role="status">
      <FileGlyph name={item.name} mimeType={item.mimeType ?? ''} size={32} />
      <span>{message}</span>
      {item.downloadUrl && ownedArtifactUrl(item.downloadUrl) && (
        <Button
          variant="outline"
          size="sm"
          render={<a href={item.downloadUrl} download={item.name} />}
        >
          <Download size={16} aria-hidden="true" />
          {commonText.download}
        </Button>
      )}
    </div>
  );
}
export function PreviewLoading() {
  return (
    <div class="artifact-loading" role="status" aria-label={mediaText.loadingPreview}>
      {[72, 88, 64, 80, 46].map((width) => (
        <Skeleton
          key={width}
          style={{
            width: `${width}%`,
          }}
        />
      ))}
    </div>
  );
}
