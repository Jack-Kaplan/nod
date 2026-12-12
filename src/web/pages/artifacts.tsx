import { commonText } from '../strings/common';
import { mediaText } from '../strings/media';
import { setter, defineView, onChanges, ComponentProps } from '../lib/view';
import { shallowRef, computed } from 'vue';
import {
  artifactSorts,
  artifactTypes,
  type ArtifactSort,
  type ArtifactType,
} from '../../shared/attachment-kind';
import type { Artifact, ArtifactEntry, ArtifactVersion } from '../../shared/contracts';
import type { Bot } from '../lib/bots';
import { ActionMenu, ActionMenuItem } from '../design/action-menu';
import { useArtifactDrawer } from '../components/artifact-context';
import { ArtifactWorkspace } from '../components/artifact-drawer';
import { AttachTargets } from '../components/file-actions';
import { DataThumbnail, thumbnailKinds } from '../components/attachment-card';
import { FileGlyph } from '../components/attachment-glyph';
import type { ImagePreview } from '../components/attachment-images';
import {
  FileImage,
  FileSpreadsheet,
  FileText,
  Filter,
  Folder,
  LayoutGrid,
  List,
  Presentation,
  Trash2,
  type IconComponent,
} from '../design/icons';
import {
  AlertDialog,
  Button,
  DialogContent,
  DialogTitle,
  Loading,
  Notice,
  SearchField,
  Toggle,
  ToggleGroup,
} from '../design/ui';
import { usePageData } from '../hooks/use-page-data';
import { api, errorMessage } from '../lib/api';
import { attachmentKind } from '../lib/attachment-kind';
import { formatDateTime, useDateFormat } from '../lib/date-format';
import { navigate } from '../lib/navigation';
import { readUiPreference, writeUiPreference } from '../lib/ui-preferences';
import './artifacts.css';
type ThumbnailKind = ComponentProps<typeof DataThumbnail>['kind'];
const typeLabels: Record<ArtifactType, string> = {
  docs: mediaText.docs,
  slides: mediaText.slides,
  data: mediaText.data,
  images: mediaText.images,
  files: 'Files',
};
const sortLabels: Record<ArtifactSort, string> = {
  newest: mediaText.newestFirst,
  oldest: mediaText.oldestFirst,
  title: mediaText.titleAToZ,
};
const typeIcons: Record<ArtifactType, IconComponent> = {
  docs: FileText,
  slides: Presentation,
  data: FileSpreadsheet,
  images: FileImage,
  files: Folder,
};
interface ArtifactList {
  artifacts: ArtifactEntry[];
  next?: string;
}
const ArtifactCards = defineView(function ArtifactCards(props: {
  artifacts: ArtifactEntry[];
  list: boolean;
  onVersions(entry: ArtifactEntry, versions: ArtifactVersion[]): void;
  onDelete(entry: ArtifactEntry): void;
}) {
  const drawer = useArtifactDrawer();
  const format = useDateFormat();
  const failed = shallowRef<string | null>(null);

  const opening = shallowRef(0);
  return () => {
    const open = async (entry: ArtifactEntry) => {
      const request = ++opening.value;
      failed.value = null;
      try {
        const { versions } = await api<{
          versions: ArtifactVersion[];
        }>(`/api/artifacts/${entry.id}/versions`);
        if (request !== opening.value) return;
        if (!versions.length) throw new Error(mediaText.theArtifactHasNoVersions);
        props.onVersions(entry, versions);
        drawer.value.open(versions[0].artifact.id);
      } catch {
        if (request === opening.value) failed.value = entry.id;
      }
    };
    return (
      <ul class={props.list ? 'artifacts-grid is-list' : 'artifacts-grid'}>
        {props.artifacts.map((entry) => {
          const kind = attachmentKind(entry.artifact.mimeType, entry.artifact.name);
          return (
            <li key={entry.id}>
              <div class="artifacts-card">
                <button type="button" class="artifacts-card-open" onClick={() => void open(entry)}>
                  {props.list ? (
                    <span class="artifacts-card-glyph" data-type={entry.type} aria-hidden="true">
                      <FileGlyph
                        name={entry.artifact.name}
                        mimeType={entry.artifact.mimeType}
                        size={20}
                      />
                    </span>
                  ) : kind === 'image' ? (
                    <span class="artifacts-card-image" aria-hidden="true">
                      <img src={entry.artifact.url} alt="" loading="lazy" decoding="async" />
                    </span>
                  ) : kind && thumbnailKinds.has(kind) ? (
                    <DataThumbnail item={entry.artifact} kind={kind as ThumbnailKind} wide />
                  ) : (
                    <span class="artifacts-card-blank" aria-hidden="true">
                      <FileGlyph
                        name={entry.artifact.name}
                        mimeType={entry.artifact.mimeType}
                        size={32}
                      />
                    </span>
                  )}
                  <span class="artifacts-card-details">
                    <span class="artifacts-card-title">{entry.title}</span>
                    <span class="artifacts-card-meta">
                      {typeLabels[entry.type]}
                      {mediaText.version}
                      {entry.version} ·{' '}
                      <time datetime={entry.createdAt}>
                        {formatDateTime(entry.createdAt, format.value)}
                      </time>
                    </span>
                  </span>
                </button>
                <Button
                  variant="ghost"
                  size="icon"
                  className="artifacts-card-delete"
                  aria-label={mediaText.deleteTitle(String(entry.title))}
                  title={commonText.delete}
                  onClick={() => props.onDelete(entry)}
                >
                  <Trash2 size={15} />
                </Button>
              </div>
              {failed.value === entry.id && (
                <Notice>{mediaText.thisArtifactCouldNotBeOpenedTry}</Notice>
              )}
            </li>
          );
        })}
      </ul>
    );
  };
});
export const Artifacts = defineView(function Artifacts(props: {
  bots?: Bot[];
  onAttach?(artifact: Artifact, botId?: string): void;
}) {
  const bots = computed(() => props.bots ?? []);
  const query = shallowRef('');

  const search = shallowRef('');

  onChanges(
    () => [query.value],
    () => {
      const timer = setTimeout(() => {
        search.value = query.value.trim();
      }, 200);
      return () => clearTimeout(timer);
    },
  );
  const type = shallowRef<ArtifactType | null>(null);

  const sort = shallowRef<ArtifactSort>(
    artifactSorts.find((item) => item === readUiPreference('nod.artifacts-sort')) ?? 'newest',
  );

  const list = shallowRef(readUiPreference('nod.artifacts-view') === 'list');

  const filter = computed(() =>
    [
      search.value && `q=${encodeURIComponent(search.value)}`,
      type.value && `type=${type.value}`,
      sort.value !== 'newest' && `sort=${sort.value}`,
    ]
      .filter(Boolean)
      .join('&'),
  );
  const pageData = usePageData<ArtifactList>(
    () => `/api/artifacts${filter.value && `?${filter.value}`}`,
  );
  const more = shallowRef<{
    filter: string;
    from?: string;
    artifacts: ArtifactEntry[];
    next?: string;
  } | null>(null);
  const setMore = setter(more);
  const current = shallowRef(filter.value);
  const removed = shallowRef(new Set<string>());
  const loaded = computed(() =>
    more.value?.filter === filter.value && more.value.from === pageData.value.data?.next
      ? more.value
      : null,
  );
  const older = computed(() => loaded.value?.artifacts ?? []);
  const next = computed(() => (loaded.value ? loaded.value.next : pageData.value.data?.next));
  const loadingOlder = shallowRef(false);

  const failed = shallowRef<string | null>(null);

  const olderFailed = computed(() => failed.value === filter.value);
  const opened = shallowRef<{
    entry: ArtifactEntry;
    versions: ArtifactVersion[];
  } | null>(null);

  const deleting = shallowRef<ArtifactEntry | null>(null);

  const busy = shallowRef(false);

  const deleteError = shallowRef('');

  const remove = async () => {
    const target = deleting.value;
    if (!target) return;
    busy.value = true;
    deleteError.value = '';
    try {
      await api(`/api/artifacts/${target.id}`, {
        method: 'DELETE',
      });
      removed.value.add(target.id);
      if (opened.value?.entry.id === target.id) opened.value = null;
      setMore((value) =>
        value
          ? {
              ...value,
              artifacts: value.artifacts.filter((entry) => entry.id !== target.id),
            }
          : value,
      );
      deleting.value = null;
      await pageData.value.refresh();
    } catch (error) {
      deleteError.value = errorMessage(error);
    } finally {
      busy.value = false;
    }
  };
  onChanges(
    () => [props.onAttach],
    () => {
      if (props.onAttach) return;
      const attached = () => navigate('/');
      window.addEventListener('nod:attach-artifact', attached);
      return () => window.removeEventListener('nod:attach-artifact', attached);
    },
  );
  return () => {
    current.value = filter.value;
    const files: ImagePreview[] = (opened.value?.versions ?? []).map(({ version, artifact }) => ({
      id: artifact.id,
      url: artifact.url,
      name: `${opened.value!.entry.title} (version ${version})${/\.(?:n8n\.json|tar\.gz|[a-z0-9]{1,10})$/i.exec(artifact.name)?.[0] ?? ''}`,
      size: artifact.size,
      mimeType: artifact.mimeType,
      version: artifact.version,
    }));
    const shown = [
      ...(pageData.value.data?.artifacts ?? []),
      ...older.value.filter(
        (entry) => !pageData.value.data?.artifacts.some((item) => item.id === entry.id),
      ),
    ];
    const loadOlder = async () => {
      if (!next.value) return;
      loadingOlder.value = true;
      failed.value = null;
      try {
        const result = await api<ArtifactList>(
          `/api/artifacts?before=${encodeURIComponent(next.value)}${filter.value && `&${filter.value}`}`,
        );
        if (current.value !== filter.value) return;
        setMore({
          filter: filter.value,
          from: loaded.value ? loaded.value.from : pageData.value.data?.next,
          artifacts: [...older.value, ...result.artifacts].filter(
            (entry) => !removed.value.has(entry.id),
          ),
          next: result.next,
        });
      } catch {
        failed.value = filter.value;
      } finally {
        loadingOlder.value = false;
      }
    };
    const workspace = (
      <ArtifactWorkspace files={files} className="artifacts-workspace">
        <div class="artifacts-scroll">
          <div class="content-page secondary-page artifacts-page">
            <div class="artifacts-toolbar">
              <SearchField
                className="artifacts-search"
                type="search"
                value={query.value}
                placeholder={commonText.search}
                aria-label={mediaText.searchByTitle}
                onInput={(event) => {
                  query.value = event.target.value;
                }}
              />
              <ActionMenu
                label={mediaText.sort}
                trigger={
                  <Button
                    variant="ghost"
                    size="icon"
                    title={mediaText.sortValue(String(sortLabels[sort.value]))}
                  >
                    <Filter size={16} />
                  </Button>
                }
              >
                {(close) =>
                  artifactSorts.map((item) => (
                    <ActionMenuItem
                      key={item}
                      checked={sort.value === item}
                      onClick={() => {
                        close();
                        sort.value = item;
                        writeUiPreference('nod.artifacts-sort', item);
                      }}
                    >
                      {sortLabels[item]}
                    </ActionMenuItem>
                  ))
                }
              </ActionMenu>
              <Button
                variant="ghost"
                size="icon"
                aria-label={list.value ? mediaText.showAsGrid : mediaText.showAsList}
                title={list.value ? mediaText.showAsGrid : mediaText.showAsList}
                onClick={() => {
                  list.value = !list.value;
                  writeUiPreference('nod.artifacts-view', list.value ? 'grid' : 'list');
                }}
              >
                {list.value ? <LayoutGrid size={16} /> : <List size={16} />}
              </Button>
            </div>
            <ToggleGroup
              className="artifacts-types"
              aria-label={mediaText.showOneType}
              value={type.value ? [type.value] : []}
              onValueChange={([value]) => {
                type.value = value ?? null;
              }}
            >
              {artifactTypes.map((item) => {
                const Icon = typeIcons[item];
                return (
                  <Toggle key={item} value={item} className="artifacts-type" data-type={item}>
                    <span class="artifacts-type-tile" aria-hidden="true">
                      <Icon size={20} stroke-width={1.75} />
                    </span>
                    {typeLabels[item]}
                  </Toggle>
                );
              })}
            </ToggleGroup>
            <div data-analytics-private>
              {pageData.value.error ? (
                <>
                  <Notice>{mediaText.yourArtifactsCouldNotBeLoaded}</Notice>
                  <Button variant="outline" onClick={() => void pageData.value.refresh()}>
                    {commonText.tryAgain}
                  </Button>
                </>
              ) : !pageData.value.data ? (
                <div role="status">
                  <Loading label={mediaText.loadingArtifacts} />
                </div>
              ) : !shown.length && (search.value || type.value) ? (
                <p class="artifacts-no-results">
                  {search.value
                    ? mediaText.nothingMatchesSearch(String(search.value))
                    : mediaText.nothingInValueYet(String(typeLabels[type.value!]))}
                </p>
              ) : !shown.length ? (
                <section class="artifacts-empty" aria-labelledby="artifacts-empty-title">
                  <span class="artifacts-empty-icon" aria-hidden="true">
                    <FileText size={32} />
                  </span>
                  <h2 id="artifacts-empty-title">{mediaText.noArtifactsYet}</h2>
                  <p>{mediaText.everyFileNodSharesIsKeptHere}</p>
                </section>
              ) : (
                <>
                  <ArtifactCards
                    artifacts={shown}
                    list={list.value}
                    onVersions={(entry, versions) => {
                      opened.value = {
                        entry,
                        versions,
                      };
                    }}
                    onDelete={(entry) => {
                      deleteError.value = '';
                      deleting.value = entry;
                    }}
                  />
                  {olderFailed.value && <Notice>{mediaText.olderArtifactsCouldNotBeLoaded}</Notice>}
                  {next.value && (
                    <Button
                      variant="outline"
                      disabled={loadingOlder.value}
                      onClick={() => void loadOlder()}
                    >
                      {mediaText.showOlderArtifacts}
                    </Button>
                  )}
                </>
              )}
            </div>
          </div>
        </div>
        <AlertDialog
          open={deleting.value !== null}
          onOpenChange={(open) => {
            if (!open && !busy.value) deleting.value = null;
          }}
        >
          <DialogContent aria-describedby={undefined}>
            <DialogTitle>
              {commonText.delete2}
              {deleting.value?.title}?
            </DialogTitle>
            <p class="field-hint">{mediaText.everyVersionIsDeletedAndTheArtifact}</p>
            {deleteError.value && <Notice>{deleteError.value}</Notice>}
            <div class="dialog-actions">
              <Button
                variant="ghost"
                disabled={busy.value}
                onClick={() => {
                  deleting.value = null;
                }}
              >
                {commonText.cancel}
              </Button>
              <Button variant="destructive" disabled={busy.value} onClick={() => void remove()}>
                {commonText.delete}
              </Button>
            </div>
          </DialogContent>
        </AlertDialog>
      </ArtifactWorkspace>
    );
    return props.onAttach ? (
      <AttachTargets.Provider
        value={{
          bots: bots.value,
          onAttach: props.onAttach,
        }}
      >
        {workspace}
      </AttachTargets.Provider>
    ) : (
      workspace
    );
  };
});
