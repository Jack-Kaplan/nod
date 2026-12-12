import { chatText } from '../strings/chat';
import { commonText } from '../strings/common';
import { injectValue, onChanges, defineView, injection } from '../lib/view';
import { computed, shallowRef } from 'vue';
import { Popover } from '../design/controls';
import { Copy, Download, List, Plus } from '../design/icons';
import type { Artifact } from '../../shared/contracts';
import type { Bot } from '../lib/bots';
import type { ImagePreview } from './attachment-images';
import { ownedArtifactUrl } from '../lib/attachment-url';
import { copyImage, selectedText } from '../lib/clipboard';
import { desktopFileAction, desktopFilesAvailable, nativeFileMenu } from '../lib/desktop';
import { errorMessage } from '../lib/api';
import { Button, PopoverPositioner, PopoverRoot } from '../design/ui';
import { analyticsForCurrentSession } from '../lib/analytics';
import { attachmentKind, textPreviewBytes } from '../lib/attachment-kind';
import { ActionMenu, ActionMenuItem, actionMenuTabTarget } from '../design/action-menu';
import { exportFile, exportFormats, tabSeparated } from '../lib/convert';
export const AttachTargets = injection<{
  bots: Bot[];
  onAttach(artifact: Artifact, botId?: string): void;
} | null>(null);
export function reuseFile(
  item: ImagePreview,
  location: 'message' | 'drawer' | 'commands' | 'composer',
  capture = analyticsForCurrentSession(),
) {
  const artifact = artifactFromPreview(item);
  if (!ownedArtifactUrl(artifact.url)) return false;
  window.dispatchEvent(
    new CustomEvent('nod:attach-artifact', {
      detail: artifact,
    }),
  );
  capture('artifact_action', {
    kind: attachmentKind(artifact.mimeType, artifact.name) ?? 'file',
    location,
    action: 'reuse_requested',
  });
  return true;
}
export function fileDrag(event: DragEvent, item: ImagePreview) {
  const artifact = artifactFromPreview(item);
  if (!ownedArtifactUrl(artifact.url)) return;
  event.dataTransfer!.setData('application/x-nod-artifact', JSON.stringify(artifact));
  event.dataTransfer!.setData('text/uri-list', new URL(artifact.url, location.origin).href);
  event.dataTransfer!.effectAllowed = 'copy';
  if (desktopFilesAvailable()) {
    event.preventDefault();
    void desktopFileAction(artifact.id, 'drag').catch((cause) =>
      window.dispatchEvent(
        new CustomEvent('nod:file-notice', {
          detail: errorMessage(cause),
        }),
      ),
    );
  }
}
export function prepareFile(item: ImagePreview) {
  const artifact = artifactFromPreview(item);
  if (desktopFilesAvailable() && ownedArtifactUrl(artifact.url))
    void desktopFileAction(artifact.id, 'prepare').catch(() => {});
}
export const FileActions = defineView(function FileActions(props: {
  item: ImagePreview;
  location?: 'message' | 'drawer';
}) {
  const location = computed(() => props.location ?? 'message');
  const attachTargets = injectValue(AttachTargets);
  const artifact = computed(() => artifactFromPreview(props.item));
  const kind = computed(() => attachmentKind(props.item.mimeType ?? '', props.item.name) ?? 'file');
  const actions = shallowRef<HTMLSpanElement | null>(null);
  const noticePanel = shallowRef<HTMLDivElement | null>(null);
  const noticeTabTarget = shallowRef<HTMLElement | null>(null);
  const focusNotice = shallowRef(false);
  const focusOrigin = shallowRef<HTMLElement | null>(null);
  const returnFocus = shallowRef(true);
  const activeId = shallowRef(props.item.id);
  const notice = shallowRef('');

  const busy = shallowRef(false);

  onChanges(
    () => [props.item.id],
    () => {
      notice.value = '';
      busy.value = false;
      focusNotice.value = false;
      focusOrigin.value = null;
    },
  );
  onChanges(
    () => [busy.value],
    () => {
      if (!busy.value || !focusNotice.value) return;
      const cancel = () => {
        focusNotice.value = false;
      };
      const moved = (event: FocusEvent) => {
        if (event.target !== focusOrigin.value) cancel();
      };
      document.addEventListener('focusin', moved, true);
      document.addEventListener('pointerdown', cancel, true);
      document.addEventListener('keydown', cancel, true);
      return () => {
        document.removeEventListener('focusin', moved, true);
        document.removeEventListener('pointerdown', cancel, true);
        document.removeEventListener('keydown', cancel, true);
      };
    },
  );
  const image = computed(() =>
    /^image\/(png|jpeg|webp|gif|avif|bmp)$/.test(props.item.mimeType ?? ''),
  );
  onChanges(
    () => [props.item.id, props.item.url, props.item.downloadUrl, image.value],
    () => {
      const target =
        actions.value?.closest<HTMLElement>(
          '.attachment-card,.attachment-image-item,.artifact-drawer-panel',
        ) ?? actions.value;
      if (!target || !desktopFilesAvailable()) return;
      const open = (event: MouseEvent) => {
        if (
          selectedText(target) ||
          (event.target as Element).closest('a[href],input,textarea,select,[contenteditable]')
        )
          return;
        event.preventDefault();
        event.stopPropagation();
        void menu();
      };
      target.addEventListener('contextmenu', open);
      return () => target.removeEventListener('contextmenu', open);
    },
  );
  onChanges(
    () => [notice.value],
    () => {
      if (!notice.value || notice.value === 'Saved to Downloads') return;
      const timer = setTimeout(() => {
        notice.value = '';
      }, 5000);
      return () => clearTimeout(timer);
    },
  );
  onChanges(
    () => [notice.value],
    () => {
      if (!notice.value) return;
      const leave = (event: FocusEvent) => {
        if (noticePanel.value?.contains(event.target as Node)) return;
        returnFocus.value = false;
        noticeTabTarget.value = null;
        notice.value = '';
      };
      const escape = (event: KeyboardEvent) => {
        if (event.key === 'Escape' && !event.isComposing) event.preventDefault();
      };
      document.addEventListener('focusin', leave);
      document.addEventListener('keydown', escape, true);
      return () => {
        document.removeEventListener('focusin', leave);
        document.removeEventListener('keydown', escape, true);
      };
    },
  );
  const converted = computed(() =>
    location.value === 'drawer' &&
    kind.value !== 'file' &&
    (kind.value === 'html' || props.item.size <= textPreviewBytes)
      ? exportFormats[kind.value]
      : undefined,
  );
  const original = computed(() =>
    kind.value === 'html'
      ? chatText.htmlFile
      : kind.value === 'markdown'
        ? chatText.markdownFile
        : kind.value === 'spreadsheet'
          ? `${/\.ods$/i.test(props.item.name) || artifact.value.mimeType.includes('opendocument') ? 'OpenDocument' : 'Excel'} file`
          : `${tabSeparated(props.item.name, artifact.value.mimeType) ? 'TSV' : 'CSV'} file`,
  );
  function attach(botId?: string, capture = analyticsForCurrentSession()) {
    if (attachTargets.value) {
      capture('artifact_action', {
        kind: kind.value,
        location: location.value,
        action: 'reuse_requested',
      });
      attachTargets.value.onAttach(artifact.value, botId);
      return;
    }
    reuseFile(props.item, location.value, capture);
  }
  async function run(action: string, origin?: HTMLElement, capture = analyticsForCurrentSession()) {
    if (action === 'reuse') {
      attach(undefined, capture);
      return;
    }
    focusOrigin.value = origin ?? null;
    focusNotice.value = action === 'save' && origin === document.activeElement;
    const id = props.item.id;
    if (activeId.value === id) busy.value = true;
    try {
      if (action === 'export' && converted.value && kind.value !== 'file') {
        const note = await exportFile(
          artifact.value.url,
          props.item.name,
          artifact.value.mimeType,
          props.item.size,
          kind.value,
          converted.value.format,
        );
        if (note && activeId.value === id) notice.value = note;
        capture('artifact_action', {
          kind: kind.value,
          location: location.value,
          action: converted.value.format === 'pdf' ? 'print' : 'download_requested',
        });
      } else if (action === 'copy') {
        await copyImage(artifact.value.url);
        capture('artifact_action', {
          kind: kind.value,
          location: location.value,
          action: 'copy',
        });
        if (activeId.value === id) notice.value = chatText.imageCopied;
      } else {
        await desktopFileAction(artifact.value.id, action as 'save' | 'open' | 'show' | 'prepare');
        if (action === 'save')
          capture('artifact_action', {
            kind: kind.value,
            location: location.value,
            action: 'download',
          });
        else if (action === 'open' || action === 'show')
          capture('artifact_action', {
            kind: kind.value,
            location: location.value,
            action: action === 'open' ? 'open' : 'reveal',
          });
        if (activeId.value === id)
          notice.value = action === 'save' ? chatText.savedToDownloads : '';
      }
    } catch (cause) {
      if (activeId.value === id) notice.value = errorMessage(cause);
    } finally {
      if (activeId.value === id) busy.value = false;
    }
  }
  async function menu() {
    const capture = analyticsForCurrentSession();
    try {
      const action = await nativeFileMenu(artifact.value.id, image.value);
      if (action) await run(action, undefined, capture);
    } catch (cause) {
      notice.value = errorMessage(cause);
    }
  }
  return () => {
    const activeConverted = converted.value;
    const activeAttachTargets = attachTargets.value;
    activeId.value = props.item.id;
    if (!ownedArtifactUrl(artifact.value.url)) return null;
    return (
      <PopoverRoot
        open={Boolean(notice.value)}
        onOpenChange={(open, details) => {
          if (open) return;
          if (['outside-press', 'focus-out'].includes(details.reason)) {
            returnFocus.value = false;
            noticeTabTarget.value = null;
          }
          notice.value = '';
        }}
      >
        <span class="file-actions" ref={actions}>
          {activeAttachTargets && activeAttachTargets.bots.length > 0 ? (
            <ActionMenu
              label={chatText.useValueInMessage(String(props.item.name))}
              trigger={
                <Button variant="ghost" size="icon" title={chatText.addToMessage}>
                  <Plus size={15} />
                </Button>
              }
            >
              {(close) => (
                <>
                  <ActionMenuItem
                    onClick={() => {
                      close();
                      attach();
                    }}
                  >
                    {commonText.nod}
                  </ActionMenuItem>
                  {activeAttachTargets.bots.map((bot) => (
                    <ActionMenuItem
                      key={bot.id}
                      onClick={() => {
                        close();
                        attach(bot.id);
                      }}
                    >
                      {bot.name}
                    </ActionMenuItem>
                  ))}
                </>
              )}
            </ActionMenu>
          ) : (
            <Button
              variant="ghost"
              size="icon"
              aria-label={chatText.useValueInMessage(String(props.item.name))}
              title={chatText.addToMessage}
              onClick={() => attach()}
            >
              <Plus size={15} />
            </Button>
          )}
          {image.value && (
            <Button
              variant="ghost"
              size="icon"
              disabled={busy.value}
              aria-label={chatText.copyImageValue(String(props.item.name))}
              title={chatText.copyImage}
              onClick={() => void run('copy')}
            >
              <Copy size={15} />
            </Button>
          )}
          {activeConverted ? (
            <ActionMenu
              label={commonText.downloadValue(String(props.item.name))}
              disabled={busy.value}
              trigger={
                <Button variant="ghost" size="icon" title={commonText.download}>
                  <Download size={15} />
                </Button>
              }
            >
              {(close) => (
                <>
                  <ActionMenuItem
                    onClick={() => {
                      close();
                      if (desktopFilesAvailable()) void run('save');
                      else {
                        const link = document.createElement('a');
                        link.href = artifact.value.url;
                        link.download = props.item.name;
                        link.click();
                        analyticsForCurrentSession()('artifact_action', {
                          kind: kind.value,
                          location: location.value,
                          action: 'download_requested',
                        });
                      }
                    }}
                  >
                    {original.value}
                  </ActionMenuItem>
                  <ActionMenuItem
                    onClick={() => {
                      close();
                      void run('export');
                    }}
                  >
                    {activeConverted.label}
                  </ActionMenuItem>
                </>
              )}
            </ActionMenu>
          ) : desktopFilesAvailable() ? (
            <Button
              variant="ghost"
              size="icon"
              disabled={busy.value}
              aria-label={chatText.saveValue(String(props.item.name))}
              title={chatText.saveToDownloads}
              onClick={(event) =>
                void run(
                  'save',
                  event.detail === 0 ? (event.currentTarget as HTMLButtonElement) : undefined,
                )
              }
            >
              <Download size={15} />
            </Button>
          ) : (
            <Button
              variant="ghost"
              size="icon"
              title={chatText.downloadFile}
              render={
                <a
                  href={artifact.value.url}
                  download={props.item.name}
                  aria-label={commonText.downloadValue(String(props.item.name))}
                />
              }
            >
              <Download size={15} />
            </Button>
          )}
          {desktopFilesAvailable() && (
            <Button
              variant="ghost"
              size="icon"
              disabled={busy.value}
              aria-label={chatText.fileActionsForValue(String(props.item.name))}
              title={chatText.moreFileActions}
              onClick={() => void menu()}
            >
              <List size={15} />
            </Button>
          )}
        </span>
        <Popover.Portal>
          <PopoverPositioner
            className="file-action-notice-positioner"
            anchor={actions}
            side="bottom"
            align="end"
            sideOffset={4}
            collisionPadding={12}
          >
            <Popover.Popup
              elementRef={noticePanel}
              role="status"
              class="file-action-notice"
              data-analytics-private
              initialFocus={() => {
                noticeTabTarget.value = null;
                returnFocus.value = true;
                const origin = focusOrigin.value;
                const focus =
                  focusNotice.value &&
                  (document.activeElement === origin ||
                    (document.activeElement === document.body && origin && !origin.isConnected));
                focusNotice.value = false;
                focusOrigin.value = null;
                return focus
                  ? (noticePanel.value?.querySelector<HTMLElement>('button') ?? noticePanel.value)
                  : false;
              }}
              onKeydownCapture={(event) => {
                if (
                  event.key !== 'Tab' ||
                  event.altKey ||
                  event.ctrlKey ||
                  event.metaKey ||
                  event.isComposing
                )
                  return;
                const items = Array.from(
                  noticePanel.value?.querySelectorAll<HTMLElement>('button:not(:disabled),a') ?? [],
                );
                if (document.activeElement !== (event.shiftKey ? items[0] : items.at(-1))) return;
                event.preventDefault();
                event.stopPropagation();
                const controls = Array.from(
                  actions.value?.querySelectorAll<HTMLElement>('button:not(:disabled),a') ?? [],
                );
                noticeTabTarget.value = actionMenuTabTarget(
                  event.shiftKey ? controls[0] : controls.at(-1),
                  event.shiftKey,
                  noticePanel.value,
                );
                notice.value = '';
              }}
              finalFocus={() => {
                if (!returnFocus.value) return false;
                const target = noticeTabTarget.value;
                if (target?.isConnected) return target;
                const focused = document.activeElement;
                if (focused !== document.body && !focused?.closest('.file-action-notice'))
                  return false;
                return (
                  actions.value?.querySelector<HTMLElement>('button:not(:disabled),a') ?? false
                );
              }}
            >
              {notice.value}
              {notice.value === 'Saved to Downloads' && (
                <>
                  <Button type="button" variant="ghost" size="sm" onClick={() => void run('open')}>
                    {commonText.open}
                  </Button>
                  <Button type="button" variant="ghost" size="sm" onClick={() => void run('show')}>
                    {chatText.showInFolder}
                  </Button>
                </>
              )}
            </Popover.Popup>
          </PopoverPositioner>
        </Popover.Portal>
      </PopoverRoot>
    );
  };
});
export function artifactFromPreview(item: ImagePreview): Artifact {
  const url = item.downloadUrl && ownedArtifactUrl(item.downloadUrl) ? item.downloadUrl : item.url;
  return {
    id: ownedArtifactUrl(url) ? url.slice('/api/artifacts/'.length) : item.id,
    name: item.name,
    mimeType: item.mimeType ?? 'application/octet-stream',
    size: item.size,
    url,
    ...(item.version
      ? {
          version: item.version,
        }
      : {}),
  };
}
