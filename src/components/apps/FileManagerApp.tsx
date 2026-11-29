import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Check,
  ChevronLeft,
  ChevronRight,
  Download,
  FileCode,
  FilePlus2,
  FileText,
  Folder,
  FolderPlus,
  HardDrive,
  Heart,
  Image as ImageIcon,
  Images,
  Info,
  LayoutGrid,
  List,
  Pencil,
  Play,
  Save,
  Search,
  Trash2,
  Upload,
  Video,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { formatBytes, formatShortDate } from '../../data/initialFiles';
import {
  deleteMediaBlobIDB,
  readCustomizationIDB,
  safeLocalStorageGet,
  safeLocalStorageSet,
  saveMediaBlobIDB,
  writeCustomizationIDB,
} from '../../lib/osPersistence';
import { FileKind, VirtualFileItem } from '../../types/os';
import { GalleryPhotoEditor } from './GalleryPhotoEditor';

interface FileManagerAppProps {
  files: VirtualFileItem[];
  onChangeFiles: React.Dispatch<React.SetStateAction<VirtualFileItem[]>>;
  onResetFiles: () => void;
}

type GalleryFilter = 'all' | 'photos' | 'videos' | 'favorites';

const GALLERY_FAVORITES_KEY = 'saffonixos_gallery_favorites_v1';

function formatGalleryDay(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return 'Recent';
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const target = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const diffDays = Math.round((today - target) / 86_400_000);
  if (diffDays === 0) return 'Today';
  if (diffDays === 1) return 'Yesterday';
  return d.toLocaleDateString(undefined, {
    month: 'long',
    day: 'numeric',
    year: d.getFullYear() === now.getFullYear() ? undefined : 'numeric',
  });
}

function formatGalleryTimestamp(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

export function FileManagerApp({
  files,
  onChangeFiles,
  onResetFiles,
}: FileManagerAppProps) {
  const [currentFolderId, setCurrentFolderId] = useState<string | null>(null);
  const [viewingTrash, setViewingTrash] = useState(false);
  const [viewingGallery, setViewingGallery] = useState(false);
  const [viewMode, setViewMode] = useState<'grid' | 'list'>('grid');
  const [searchQuery, setSearchQuery] = useState('');
  const [mobileSearchOpen, setMobileSearchOpen] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [openedFileId, setOpenedFileId] = useState<string | null>(null);
  const [editorDraft, setEditorDraft] = useState('');
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');
  const [draggedItemId, setDraggedItemId] = useState<string | null>(null);
  const [dropTargetId, setDropTargetId] = useState<string | null>(null);

  // iOS Gallery state
  const [galleryFilter, setGalleryFilter] = useState<GalleryFilter>('all');
  const [galleryDensity, setGalleryDensity] = useState<'cozy' | 'compact'>('cozy');
  const [gallerySelectMode, setGallerySelectMode] = useState(false);
  const [gallerySelectedIds, setGallerySelectedIds] = useState<string[]>([]);
  const [lightboxItemId, setLightboxItemId] = useState<string | null>(null);
  const [lightboxZoomed, setLightboxZoomed] = useState(false);
  const [showLightboxInfo, setShowLightboxInfo] = useState(false);
  const [editingPhotoId, setEditingPhotoId] = useState<string | null>(null);
  const [favoriteIds, setFavoriteIds] = useState<string[]>(() => {
    const stored = safeLocalStorageGet<string[]>(GALLERY_FAVORITES_KEY);
    return Array.isArray(stored) ? stored.filter((id): id is string => typeof id === 'string') : [];
  });

  const initialLocalFavsRef = useRef<boolean>(
    Array.isArray(safeLocalStorageGet(GALLERY_FAVORITES_KEY))
  );
  const uploadInputRef = useRef<HTMLInputElement>(null);
  const galleryUploadInputRef = useRef<HTMLInputElement>(null);
  const favHydratedRef = useRef(false);
  const touchStartXRef = useRef<number | null>(null);

  useEffect(() => {
    let cancelled = false;
    void readCustomizationIDB<string[]>(GALLERY_FAVORITES_KEY).then((stored) => {
      if (cancelled) return;
      favHydratedRef.current = true;
      if (Array.isArray(stored) && !initialLocalFavsRef.current) {
        const clean = stored.filter((id): id is string => typeof id === 'string');
        setFavoriteIds(clean);
        safeLocalStorageSet(GALLERY_FAVORITES_KEY, clean);
      }
    });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!favHydratedRef.current) return;
    safeLocalStorageSet(GALLERY_FAVORITES_KEY, favoriteIds);
    void writeCustomizationIDB(GALLERY_FAVORITES_KEY, favoriteIds);
  }, [favoriteIds]);

  const favoriteSet = useMemo(() => new Set(favoriteIds), [favoriteIds]);

  const totalUsedBytes = useMemo(
    () => files.reduce((acc, item) => acc + item.sizeBytes, 0),
    [files]
  );

  const allMediaItems = useMemo(
    () =>
      files
        .filter(
          (f) =>
            !f.trashed &&
            ((f.kind === 'image' && Boolean(f.imageUrl)) ||
              (f.kind === 'video' && Boolean(f.videoUrl)))
        )
        .sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime()),
    [files]
  );

  const filteredGalleryItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return allMediaItems.filter((item) => {
      if (galleryFilter === 'photos' && item.kind !== 'image') return false;
      if (galleryFilter === 'videos' && item.kind !== 'video') return false;
      if (galleryFilter === 'favorites' && !favoriteSet.has(item.id)) return false;
      if (q && !item.name.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [allMediaItems, galleryFilter, favoriteSet, searchQuery]);

  const groupedGallery = useMemo(() => {
    const groups: Array<{ label: string; items: VirtualFileItem[] }> = [];
    for (const item of filteredGalleryItems) {
      const label = formatGalleryDay(item.updatedAt);
      const last = groups[groups.length - 1];
      if (last && last.label === label) {
        last.items.push(item);
      } else {
        groups.push({ label, items: [item] });
      }
    }
    return groups;
  }, [filteredGalleryItems]);

  const lightboxIndex = useMemo(
    () =>
      lightboxItemId
        ? filteredGalleryItems.findIndex((item) => item.id === lightboxItemId)
        : -1,
    [filteredGalleryItems, lightboxItemId]
  );

  const lightboxItem =
    lightboxIndex >= 0 ? filteredGalleryItems[lightboxIndex] : null;

  useEffect(() => {
    if (!lightboxItem) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setLightboxItemId(null);
        setLightboxZoomed(false);
        setShowLightboxInfo(false);
      } else if (e.key === 'ArrowLeft' && lightboxIndex > 0) {
        setLightboxItemId(filteredGalleryItems[lightboxIndex - 1].id);
        setLightboxZoomed(false);
      } else if (e.key === 'ArrowRight' && lightboxIndex < filteredGalleryItems.length - 1) {
        setLightboxItemId(filteredGalleryItems[lightboxIndex + 1].id);
        setLightboxZoomed(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [lightboxItem, lightboxIndex, filteredGalleryItems]);

  // User-created root folders (exclude legacy Camera folder from Files)
  const rootFolders = useMemo(
    () =>
      files
        .filter(
          (f) =>
            !f.trashed &&
            !f.galleryOnly &&
            f.parentId === null &&
            f.kind === 'folder' &&
            f.name.toLowerCase() !== 'camera'
        )
        .sort((a, b) => a.name.localeCompare(b.name)),
    [files]
  );

  // Build breadcrumb path
  const breadcrumbs = useMemo(() => {
    if (viewingGallery) return [{ id: 'gallery', name: 'Photos Gallery' }];
    if (viewingTrash) return [{ id: 'trash', name: 'Trash' }];
    const trail: Array<{ id: string | null; name: string }> = [{ id: null, name: 'Saffonixos Drive' }];
    let pointer = currentFolderId;
    const stack: Array<{ id: string; name: string }> = [];
    while (pointer) {
      const folder = files.find((f) => f.id === pointer);
      if (!folder) break;
      stack.unshift({ id: folder.id, name: folder.name });
      pointer = folder.parentId;
    }
    return [...trail, ...stack];
  }, [currentFolderId, files, viewingTrash, viewingGallery]);

  const visibleItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return files
      .filter((item) => {
        if (item.galleryOnly) return false;
        if (item.kind === 'folder' && item.parentId === null && item.name.toLowerCase() === 'camera') {
          return false;
        }
        if (viewingTrash) {
          if (!item.trashed) return false;
        } else {
          if (item.trashed) return false;
          if (!q && item.parentId !== currentFolderId) return false;
        }
        if (q) {
          return item.name.toLowerCase().includes(q);
        }
        return true;
      })
      .sort((a, b) => {
        if (a.kind === 'folder' && b.kind !== 'folder') return -1;
        if (a.kind !== 'folder' && b.kind === 'folder') return 1;
        return a.name.localeCompare(b.name);
      });
  }, [files, viewingTrash, currentFolderId, searchQuery]);

  const openedFile = useMemo(
    () => files.find((f) => f.id === openedFileId) ?? null,
    [files, openedFileId]
  );

  const selectedFile = useMemo(
    () => files.find((f) => f.id === selectedId) ?? null,
    [files, selectedId]
  );

  const navigateSidebar = (loc: 'root' | 'trash' | 'gallery' | string) => {
    setOpenedFileId(null);
    setSelectedId(null);
    setSearchQuery('');
    setLightboxItemId(null);
    setGallerySelectMode(false);
    setGallerySelectedIds([]);
    if (loc === 'gallery') {
      setViewingGallery(true);
      setViewingTrash(false);
      return;
    }
    setViewingGallery(false);
    if (loc === 'trash') {
      setViewingTrash(true);
      return;
    }
    setViewingTrash(false);
    setCurrentFolderId(loc === 'root' ? null : loc);
  };

  const handleOpenItem = (item: VirtualFileItem) => {
    if (item.kind === 'folder' && !item.trashed) {
      setViewingTrash(false);
      setViewingGallery(false);
      setCurrentFolderId(item.id);
      setSelectedId(null);
      return;
    }
    if (item.kind !== 'folder') {
      setOpenedFileId(item.id);
      setEditorDraft(item.content ?? '');
    }
  };

  const handleCreateFolder = () => {
    if (viewingTrash || viewingGallery) return;
    const baseName = 'New Folder';
    let idx = 1;
    let candidate = baseName;
    while (files.some((f) => !f.trashed && f.parentId === currentFolderId && f.name === candidate)) {
      idx++;
      candidate = `${baseName} ${idx}`;
    }
    const newFolder: VirtualFileItem = {
      id: `folder-${Date.now()}`,
      name: candidate,
      parentId: currentFolderId,
      kind: 'folder',
      sizeBytes: 0,
      updatedAt: new Date().toISOString(),
    };
    onChangeFiles((prev) => [...prev, newFolder]);
    setSelectedId(newFolder.id);
    setRenamingId(newFolder.id);
    setRenameDraft(newFolder.name);
  };

  const handleCreateNote = () => {
    if (viewingTrash || viewingGallery) return;
    const baseName = 'Untitled_Note.md';
    let idx = 1;
    let candidate = baseName;
    while (files.some((f) => !f.trashed && f.parentId === currentFolderId && f.name === candidate)) {
      idx++;
      candidate = `Untitled_Note_${idx}.md`;
    }
    const content = `# ${candidate.replace('.md', '')}\n\nWrite your notes here...\n`;
    const newNote: VirtualFileItem = {
      id: `file-${Date.now()}`,
      name: candidate,
      parentId: currentFolderId,
      kind: 'text',
      sizeBytes: new Blob([content]).size,
      updatedAt: new Date().toISOString(),
      mimeType: 'text/markdown',
      content,
    };
    onChangeFiles((prev) => [...prev, newNote]);
    setSelectedId(newNote.id);
    setOpenedFileId(newNote.id);
    setEditorDraft(content);
  };

  const ingestUploadedFiles = async (fileList: FileList | null, targetParentId: string | null) => {
    if (!fileList) return;
    const uploadedItems: VirtualFileItem[] = [];
    for (const file of Array.from(fileList)) {
      const nowIso = new Date().toISOString();
      if (file.type.startsWith('image/') || file.type.startsWith('video/')) {
        const isVideo = file.type.startsWith('video/');
        const mediaId = `upload-media-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
        await saveMediaBlobIDB(mediaId, file);
        const objectUrl = URL.createObjectURL(file);
        uploadedItems.push({
          id: `upload-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          name: file.name,
          parentId: targetParentId,
          kind: isVideo ? 'video' : 'image',
          sizeBytes: file.size,
          updatedAt: nowIso,
          mimeType: file.type,
          mediaId,
          ...(isVideo ? { videoUrl: objectUrl } : { imageUrl: objectUrl }),
        });
      } else {
        const textContent = await file.text();
        const isCode = /\.(json|ts|tsx|js|css|html|py)$/i.test(file.name);
        uploadedItems.push({
          id: `upload-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          name: file.name,
          parentId: targetParentId,
          kind: isCode ? 'code' : 'text',
          sizeBytes: file.size,
          updatedAt: nowIso,
          mimeType: file.type || 'text/plain',
          content: textContent,
        });
      }
    }
    if (uploadedItems.length > 0) {
      onChangeFiles((prev) => [...prev, ...uploadedItems]);
    }
  };

  const handleUploadFiles = (e: React.ChangeEvent<HTMLInputElement>) => {
    const fileList = e.target.files;
    if (!fileList || viewingTrash) return;
    void ingestUploadedFiles(fileList, viewingGallery ? null : currentFolderId);
    e.target.value = '';
  };

  const handleMoveToFolder = (itemId: string, targetFolderId: string | null) => {
    if (itemId === targetFolderId) return;
    onChangeFiles((prev) =>
      prev.map((item) =>
        item.id === itemId
          ? {
              ...item,
              parentId: targetFolderId,
              trashed: false,
              updatedAt: new Date().toISOString(),
            }
          : item
      )
    );
  };

  const handleMoveToTrash = (itemId: string) => {
    onChangeFiles((prev) =>
      prev.map((item) =>
        item.id === itemId
          ? { ...item, trashed: true, previousParentId: item.parentId }
          : item
      )
    );
    if (openedFileId === itemId) setOpenedFileId(null);
    if (selectedId === itemId) setSelectedId(null);
    if (lightboxItemId === itemId) {
      const next = filteredGalleryItems.find((i) => i.id !== itemId);
      setLightboxItemId(next ? next.id : null);
    }
  };

  const handleBatchTrashSelected = () => {
    if (gallerySelectedIds.length === 0) return;
    const toTrash = new Set(gallerySelectedIds);
    onChangeFiles((prev) =>
      prev.map((item) =>
        toTrash.has(item.id)
          ? { ...item, trashed: true, previousParentId: item.parentId }
          : item
      )
    );
    setGallerySelectedIds([]);
    setGallerySelectMode(false);
  };

  const handleBatchFavoriteSelected = () => {
    if (gallerySelectedIds.length === 0) return;
    setFavoriteIds((prev) => Array.from(new Set([...prev, ...gallerySelectedIds])));
    setGallerySelectedIds([]);
    setGallerySelectMode(false);
  };

  const toggleFavorite = (id: string) => {
    setFavoriteIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  const handleDownloadMedia = (item: VirtualFileItem) => {
    const url = item.imageUrl || item.videoUrl;
    if (!url) return;
    const a = document.createElement('a');
    a.href = url;
    a.download = item.name;
    document.body.appendChild(a);
    a.click();
    a.remove();
  };

  const handleRestore = (itemId: string) => {
    onChangeFiles((prev) =>
      prev.map((item) =>
        item.id === itemId
          ? {
              ...item,
              trashed: false,
              parentId: item.previousParentId ?? null,
            }
          : item
      )
    );
  };

  const handlePermanentDelete = (itemId: string) => {
    const target = files.find((f) => f.id === itemId);
    if (target?.mediaId) {
      void deleteMediaBlobIDB(target.mediaId);
    }
    onChangeFiles((prev) => prev.filter((item) => item.id !== itemId));
    if (selectedId === itemId) setSelectedId(null);
  };

  const handleEmptyTrash = () => {
    files
      .filter((item) => item.trashed && item.mediaId)
      .forEach((item) => void deleteMediaBlobIDB(item.mediaId!));
    onChangeFiles((prev) => prev.filter((item) => !item.trashed));
  };

  const handleSaveEditedPhoto = async (
    sourceItem: VirtualFileItem,
    blob: Blob,
    mode: 'overwrite' | 'copy'
  ) => {
    const nowIso = new Date().toISOString();
    const newMediaId = `edited-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    await saveMediaBlobIDB(newMediaId, blob);
    const objectUrl = URL.createObjectURL(blob);

    if (mode === 'overwrite') {
      if (sourceItem.mediaId && sourceItem.mediaId !== newMediaId) {
        void deleteMediaBlobIDB(sourceItem.mediaId);
      }
      onChangeFiles((prev) =>
        prev.map((f) =>
          f.id === sourceItem.id
            ? {
                ...f,
                mediaId: newMediaId,
                imageUrl: objectUrl,
                sizeBytes: blob.size,
                mimeType: 'image/jpeg',
                updatedAt: nowIso,
              }
            : f
        )
      );
      setEditingPhotoId(null);
    } else {
      const dot = sourceItem.name.lastIndexOf('.');
      const stem = dot > 0 ? sourceItem.name.slice(0, dot) : sourceItem.name;
      const copyName = `${stem}_edited.jpg`;
      const copyItem: VirtualFileItem = {
        id: `cam-edit-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        name: copyName,
        parentId: sourceItem.galleryOnly ? null : sourceItem.parentId,
        kind: 'image',
        sizeBytes: blob.size,
        updatedAt: nowIso,
        mimeType: 'image/jpeg',
        mediaId: newMediaId,
        imageUrl: objectUrl,
        galleryOnly: sourceItem.galleryOnly ?? true,
      };
      onChangeFiles((prev) => [...prev, copyItem]);
      setEditingPhotoId(null);
      setLightboxItemId(copyItem.id);
    }
  };

  const handleSaveEditor = () => {
    if (!openedFile) return;
    onChangeFiles((prev) =>
      prev.map((item) =>
        item.id === openedFile.id
          ? {
              ...item,
              content: editorDraft,
              sizeBytes: new Blob([editorDraft]).size,
              updatedAt: new Date().toISOString(),
            }
          : item
      )
    );
  };

  const commitRename = () => {
    if (!renamingId || !renameDraft.trim()) {
      setRenamingId(null);
      return;
    }
    onChangeFiles((prev) =>
      prev.map((item) =>
        item.id === renamingId
          ? { ...item, name: renameDraft.trim(), updatedAt: new Date().toISOString() }
          : item
      )
    );
    setRenamingId(null);
  };

  const renderIcon = (kind: FileKind, size = 20) => {
    switch (kind) {
      case 'folder':
        return <Folder size={size} className="text-amber-500" strokeWidth={1.8} />;
      case 'image':
        return <ImageIcon size={size} className="text-emerald-500" strokeWidth={1.8} />;
      case 'video':
        return <Video size={size} className="text-amber-500" strokeWidth={1.8} />;
      case 'code':
        return <FileCode size={size} className="text-sky-500" strokeWidth={1.8} />;
      default:
        return <FileText size={size} className="text-zinc-500 dark:text-zinc-400" strokeWidth={1.8} />;
    }
  };

  const sidebarLocations = [
    { id: 'root', label: 'Saffonixos Drive', icon: <HardDrive size={14} />, targetId: null as string | null },
    { id: 'gallery', label: 'Photos Gallery', icon: <Images size={14} className="text-sky-500" />, targetId: 'gallery' as string | null },
    ...rootFolders.map((folder) => ({
      id: folder.id,
      label: folder.name,
      icon: <Folder size={14} className="text-amber-500" />,
      targetId: folder.id as string | null,
    })),
    { id: 'trash', label: 'Trash', icon: <Trash2 size={14} />, targetId: 'trash' as string | null },
  ];

  return (
    <div className="h-full flex flex-col @md:flex-row bg-white dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100 relative overflow-hidden">
      {/* Hidden upload inputs */}
      <input
        ref={uploadInputRef}
        type="file"
        multiple
        className="hidden"
        onChange={handleUploadFiles}
      />
      <input
        ref={galleryUploadInputRef}
        type="file"
        accept="image/*,video/*"
        multiple
        className="hidden"
        onChange={handleUploadFiles}
      />

      {/* Sidebar: Horizontal rail on compact windows, vertical on wider windows */}
      <aside className="w-full @md:w-44 border-b @md:border-b-0 @md:border-r border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-950 flex flex-row @md:flex-col justify-between shrink-0 overflow-x-auto">
        <div className="p-2 @md:p-2.5 flex flex-row @md:flex-col gap-1 min-w-max @md:min-w-0">
          <div className="hidden @md:block px-2 py-1 text-[11px] font-semibold text-zinc-500 dark:text-zinc-400">
            Locations
          </div>
          {sidebarLocations.map((loc) => {
            const isActive =
              loc.id === 'gallery'
                ? viewingGallery
                : loc.id === 'trash'
                  ? viewingTrash && !viewingGallery
                  : !viewingTrash && !viewingGallery && currentFolderId === loc.targetId;
            const isDrop = dropTargetId === loc.id;

            return (
              <button
                key={loc.id}
                type="button"
                onClick={() => navigateSidebar(loc.id)}
                onDragOver={(e) => {
                  if (loc.id === 'gallery') return;
                  e.preventDefault();
                  setDropTargetId(loc.id);
                }}
                onDragLeave={() => setDropTargetId(null)}
                onDrop={(e) => {
                  if (loc.id === 'gallery') return;
                  e.preventDefault();
                  setDropTargetId(null);
                  if (!draggedItemId) return;
                  if (loc.id === 'trash') {
                    handleMoveToTrash(draggedItemId);
                  } else {
                    handleMoveToFolder(draggedItemId, loc.targetId);
                  }
                  setDraggedItemId(null);
                }}
                className={`px-2.5 py-1.5 @md:py-2 flex items-center justify-between gap-2 text-xs font-medium rounded-[2px] border transition-colors whitespace-nowrap @md:w-full cursor-pointer ${
                  isDrop
                    ? 'border-amber-500 bg-amber-500/15 text-amber-500'
                    : isActive
                      ? 'border-amber-500/70 bg-white dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100'
                      : 'border-transparent text-zinc-600 dark:text-zinc-400 hover:bg-zinc-200/70 dark:hover:bg-zinc-900'
                }`}
              >
                <span className="flex items-center gap-2 min-w-0">
                  {loc.icon}
                  <span className="truncate">{loc.label}</span>
                </span>
                {loc.id === 'gallery' && allMediaItems.length > 0 && (
                  <span className="text-[10px] font-mono tabular-nums text-zinc-400">
                    {allMediaItems.length}
                  </span>
                )}
              </button>
            );
          })}
        </div>

        {/* Storage Quota Meter (Wide Window Sidebar Footer) */}
        <div className="hidden @md:block p-3 border-t border-zinc-200 dark:border-zinc-800 space-y-2">
          <div className="flex items-center justify-between text-[11px]">
            <span className="text-zinc-500">Storage</span>
            <span className="font-mono tabular-nums text-zinc-700 dark:text-zinc-300">
              {formatBytes(totalUsedBytes)} / 512 MB
            </span>
          </div>
          <div className="h-1.5 w-full bg-zinc-200 dark:bg-zinc-800 rounded-[1px] overflow-hidden">
            <div
              className="h-full bg-emerald-500 rounded-[1px]"
              style={{
                width: `${
                  totalUsedBytes === 0
                    ? 0
                    : Math.min(100, Math.max(2, (totalUsedBytes / (512 * 1024 * 1024)) * 100))
                }%`,
              }}
            />
          </div>
          {files.length > 0 && (
            <button
              type="button"
              onClick={onResetFiles}
              className="w-full py-1.5 text-[11px] font-medium border border-zinc-300 dark:border-zinc-800 hover:border-red-500 hover:text-red-500 rounded-[2px] text-zinc-600 dark:text-zinc-400 flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <Trash2 size={11} />
              Clear Drive
            </button>
          )}
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex-1 flex flex-col min-w-0 min-h-0">
        {/* Toolbar */}
        <div className="h-11 px-3 border-b border-zinc-200 dark:border-zinc-800 flex items-center justify-between gap-2 bg-white dark:bg-zinc-900 shrink-0">
          {/* Breadcrumbs */}
          <div className="flex items-center gap-1 min-w-0 overflow-x-auto">
            {currentFolderId && !viewingTrash && !viewingGallery && (
              <button
                type="button"
                onClick={() => {
                  const curr = files.find((f) => f.id === currentFolderId);
                  setCurrentFolderId(curr?.parentId ?? null);
                }}
                aria-label="Go up"
                className="w-7 h-7 flex items-center justify-center border border-zinc-200 dark:border-zinc-800 hover:border-amber-500 rounded-[2px] shrink-0 mr-1 cursor-pointer"
              >
                <ArrowLeft size={13} />
              </button>
            )}
            {breadcrumbs.map((crumb, idx) => (
              <React.Fragment key={crumb.id ?? 'root'}>
                {idx > 0 && <ChevronRight size={13} className="text-zinc-400 shrink-0" />}
                <button
                  type="button"
                  onClick={() => {
                    if (crumb.id === 'trash' || crumb.id === 'gallery') return;
                    setViewingTrash(false);
                    setViewingGallery(false);
                    setCurrentFolderId(crumb.id);
                    setOpenedFileId(null);
                  }}
                  onDragOver={(e) => {
                    if (crumb.id !== 'trash' && crumb.id !== 'gallery') {
                      e.preventDefault();
                      setDropTargetId(`crumb-${crumb.id ?? 'root'}`);
                    }
                  }}
                  onDragLeave={() => setDropTargetId(null)}
                  onDrop={(e) => {
                    e.preventDefault();
                    setDropTargetId(null);
                    if (draggedItemId && crumb.id !== 'trash' && crumb.id !== 'gallery') {
                      handleMoveToFolder(draggedItemId, crumb.id);
                      setDraggedItemId(null);
                    }
                  }}
                  className={`px-2 py-1 text-xs font-medium rounded-[2px] whitespace-nowrap transition-colors ${
                    dropTargetId === `crumb-${crumb.id ?? 'root'}`
                      ? 'bg-amber-500 text-zinc-950'
                      : idx === breadcrumbs.length - 1
                        ? 'text-zinc-900 dark:text-zinc-100 font-semibold'
                        : 'text-zinc-500 hover:text-zinc-900 dark:hover:text-zinc-100'
                  }`}
                >
                  {crumb.name}
                </button>
              </React.Fragment>
            ))}
          </div>

          {/* Search & Actions */}
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => setMobileSearchOpen((v) => !v)}
              aria-label="Toggle search"
              title="Search"
              className={`@md:hidden w-8 h-8 flex items-center justify-center border rounded-[2px] cursor-pointer ${
                mobileSearchOpen || searchQuery
                  ? 'border-amber-500 bg-amber-500/15 text-amber-500'
                  : 'border-zinc-300 dark:border-zinc-800'
              }`}
            >
              <Search size={13} />
            </button>

            <div className="relative hidden @md:block">
              <Search size={12} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-zinc-400" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder={viewingGallery ? 'Search photos...' : 'Search files...'}
                className="h-8 w-36 @lg:w-44 pl-7 pr-2 text-xs border border-zinc-300 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-950 rounded-[2px] focus:outline-none focus:border-amber-500"
              />
            </div>

            {viewingGallery ? (
              <>
                <button
                  type="button"
                  onClick={() => galleryUploadInputRef.current?.click()}
                  className="gpu-120 h-8 px-2.5 flex items-center gap-1 text-xs font-semibold bg-sky-500 hover:bg-sky-400 text-white rounded-[2px] whitespace-nowrap cursor-pointer shrink-0"
                >
                  <Upload size={12} />
                  <span>Add Media</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setGallerySelectMode((v) => !v);
                    setGallerySelectedIds([]);
                  }}
                  className={`gpu-120 h-8 px-2.5 text-xs font-semibold rounded-[2px] border whitespace-nowrap cursor-pointer shrink-0 ${
                    gallerySelectMode
                      ? 'border-sky-500 bg-sky-500/15 text-sky-500'
                      : 'border-zinc-300 dark:border-zinc-800 hover:border-sky-500'
                  }`}
                >
                  {gallerySelectMode ? 'Done' : 'Select'}
                </button>
                <button
                  type="button"
                  onClick={() => setGalleryDensity((d) => (d === 'cozy' ? 'compact' : 'cozy'))}
                  title="Toggle grid density"
                  aria-label="Toggle grid density"
                  className="w-8 h-8 flex items-center justify-center border border-zinc-300 dark:border-zinc-800 hover:border-sky-500 rounded-[2px] cursor-pointer shrink-0"
                >
                  <LayoutGrid size={13} />
                </button>
              </>
            ) : !viewingTrash ? (
              <>
                <button
                  type="button"
                  onClick={handleCreateFolder}
                  title="New Folder"
                  className="gpu-120 h-8 px-2.5 flex items-center gap-1 text-xs font-medium border border-zinc-300 dark:border-zinc-800 hover:border-amber-500 rounded-[2px] whitespace-nowrap cursor-pointer shrink-0"
                >
                  <FolderPlus size={13} />
                  <span className="hidden @lg:inline">Folder</span>
                </button>
                <button
                  type="button"
                  onClick={handleCreateNote}
                  title="New Note"
                  className="gpu-120 h-8 px-2.5 flex items-center gap-1 text-xs font-medium border border-zinc-300 dark:border-zinc-800 hover:border-amber-500 rounded-[2px] whitespace-nowrap cursor-pointer shrink-0"
                >
                  <FilePlus2 size={13} />
                  <span className="hidden @lg:inline">Note</span>
                </button>
                <button
                  type="button"
                  onClick={() => uploadInputRef.current?.click()}
                  title="Upload File"
                  className="gpu-120 h-8 px-2.5 flex items-center gap-1 text-xs font-medium border border-zinc-300 dark:border-zinc-800 hover:border-amber-500 rounded-[2px] whitespace-nowrap cursor-pointer shrink-0"
                >
                  <Upload size={13} />
                  <span className="hidden @lg:inline">Upload</span>
                </button>
              </>
            ) : (
              <button
                type="button"
                onClick={handleEmptyTrash}
                className="gpu-120 h-8 px-2.5 text-xs font-medium bg-red-600 text-white hover:bg-red-500 rounded-[2px] cursor-pointer whitespace-nowrap shrink-0"
              >
                Empty Trash
              </button>
            )}

            {!viewingGallery && (
              <div className="flex border border-zinc-300 dark:border-zinc-800 rounded-[2px] shrink-0">
                <button
                  type="button"
                  onClick={() => setViewMode('grid')}
                  aria-label="Grid view"
                  className={`w-8 h-8 flex items-center justify-center cursor-pointer ${
                    viewMode === 'grid' ? 'bg-zinc-200 dark:bg-zinc-800' : ''
                  }`}
                >
                  <LayoutGrid size={13} />
                </button>
                <button
                  type="button"
                  onClick={() => setViewMode('list')}
                  aria-label="List view"
                  className={`w-8 h-8 flex items-center justify-center border-l border-zinc-300 dark:border-zinc-800 cursor-pointer ${
                    viewMode === 'list' ? 'bg-zinc-200 dark:bg-zinc-800' : ''
                  }`}
                >
                  <List size={13} />
                </button>
              </div>
            )}
          </div>
        </div>

        {/* Mobile Search Bar */}
        {mobileSearchOpen && (
          <div className="@md:hidden px-3 py-2 border-b border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-950 flex items-center gap-2 shrink-0">
            <div className="relative flex-1">
              <Search size={12} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-zinc-400" />
              <input
                type="text"
                autoFocus
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder={viewingGallery ? 'Search photos...' : 'Search files...'}
                className="w-full h-8 pl-7 pr-2 text-xs border border-zinc-300 dark:border-zinc-800 bg-white dark:bg-zinc-900 rounded-[2px] focus:outline-none focus:border-amber-500"
              />
            </div>
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                className="h-8 px-2.5 text-xs border border-zinc-300 dark:border-zinc-700 rounded-[2px] cursor-pointer whitespace-nowrap"
              >
                Clear
              </button>
            )}
          </div>
        )}

        {/* Body: Either iOS Photos Gallery OR Classic File Manager */}
        {viewingGallery ? (
          <div className="flex-1 flex flex-col min-h-0 overflow-hidden bg-zinc-50/70 dark:bg-zinc-950 anim-120-fade">
            {/* iOS Segmented Filter Bar */}
            <div className="px-3 py-2 border-b border-zinc-200 dark:border-zinc-800 bg-white/80 dark:bg-zinc-900/80 backdrop-blur-md flex flex-wrap items-center justify-between gap-2 shrink-0">
              <div className="inline-flex p-0.5 bg-zinc-200/80 dark:bg-zinc-800/90 rounded-[6px]">
                {(
                  [
                    { id: 'all', label: 'All' },
                    { id: 'photos', label: 'Photos' },
                    { id: 'videos', label: 'Videos' },
                    { id: 'favorites', label: 'Favorites' },
                  ] as Array<{ id: GalleryFilter; label: string }>
                ).map((seg) => (
                  <button
                    key={seg.id}
                    type="button"
                    onClick={() => setGalleryFilter(seg.id)}
                    className={`gpu-120 px-3 py-1 text-[11px] font-semibold rounded-[5px] transition-colors duration-150 whitespace-nowrap cursor-pointer ${
                      galleryFilter === seg.id
                        ? 'bg-white dark:bg-zinc-950 text-zinc-900 dark:text-white shadow-sm'
                        : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100'
                    }`}
                  >
                    {seg.label}
                  </button>
                ))}
              </div>

              {gallerySelectMode && gallerySelectedIds.length > 0 ? (
                <div className="flex items-center gap-1.5 anim-120-pop">
                  <span className="text-[11px] font-medium text-zinc-500 tabular-nums mr-1">
                    {gallerySelectedIds.length} selected
                  </span>
                  <button
                    type="button"
                    onClick={handleBatchFavoriteSelected}
                    className="h-7 px-2.5 text-[11px] font-semibold bg-rose-500/15 text-rose-500 hover:bg-rose-500/25 rounded-[4px] flex items-center gap-1 cursor-pointer"
                  >
                    <Heart size={11} />
                    Favorite
                  </button>
                  <button
                    type="button"
                    onClick={handleBatchTrashSelected}
                    className="h-7 px-2.5 text-[11px] font-semibold bg-red-600 hover:bg-red-500 text-white rounded-[4px] flex items-center gap-1 cursor-pointer"
                  >
                    <Trash2 size={11} />
                    Trash
                  </button>
                </div>
              ) : (
                <div className="text-[11px] text-zinc-500 dark:text-zinc-400 font-mono tabular-nums">
                  {filteredGalleryItems.length}{' '}
                  {filteredGalleryItems.length === 1 ? 'item' : 'items'}
                </div>
              )}
            </div>

            {/* Chronological Photo & Video Grid */}
            <div className="flex-1 overflow-y-auto p-2 @sm:p-3 space-y-5">
              {groupedGallery.length === 0 ? (
                <div className="h-full min-h-[200px] flex flex-col items-center justify-center text-center p-6">
                  <div className="w-14 h-14 bg-sky-500/15 text-sky-500 rounded-2xl flex items-center justify-center mb-3">
                    <Images size={26} />
                  </div>
                  <h3 className="text-sm font-bold tracking-tight">
                    {galleryFilter === 'favorites'
                      ? 'No Favorite Media'
                      : galleryFilter === 'videos'
                        ? 'No Videos Yet'
                        : 'Your Photos Gallery is Empty'}
                  </h3>
                  <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-1 mb-4 max-w-xs leading-relaxed">
                    Capture photos or videos with Camera, or import images and videos directly into Saffonixos Drive.
                  </p>
                  <button
                    type="button"
                    onClick={() => galleryUploadInputRef.current?.click()}
                    className="h-8 px-4 bg-sky-500 hover:bg-sky-400 text-white text-xs font-semibold rounded-[6px] flex items-center gap-1.5 cursor-pointer"
                  >
                    <Upload size={13} />
                    Import Photos or Videos
                  </button>
                </div>
              ) : (
                groupedGallery.map((group) => (
                  <section key={group.label} className="space-y-1.5">
                    <div className="sticky top-0 z-[2] py-1 px-1 bg-zinc-50/90 dark:bg-zinc-950/90 backdrop-blur-md flex items-center justify-between">
                      <h3 className="text-xs @sm:text-sm font-bold tracking-tight">
                        {group.label}
                      </h3>
                      <span className="text-[11px] text-zinc-500 dark:text-zinc-400 font-mono tabular-nums">
                        {group.items.length}
                      </span>
                    </div>

                    <div
                      className={`grid gap-1 @sm:gap-1.5 ${
                        galleryDensity === 'compact'
                          ? 'grid-cols-4 @sm:grid-cols-6 @lg:grid-cols-8'
                          : 'grid-cols-3 @sm:grid-cols-4 @lg:grid-cols-6'
                      }`}
                    >
                      {group.items.map((item) => {
                        const isFav = favoriteSet.has(item.id);
                        const isPicked = gallerySelectedIds.includes(item.id);
                        return (
                          <div
                            key={item.id}
                            onClick={() => {
                              if (gallerySelectMode) {
                                setGallerySelectedIds((prev) =>
                                  prev.includes(item.id)
                                    ? prev.filter((id) => id !== item.id)
                                    : [...prev, item.id]
                                );
                              } else {
                                setLightboxItemId(item.id);
                                setLightboxZoomed(false);
                                setShowLightboxInfo(false);
                              }
                            }}
                            className={`gpu-120 group relative aspect-square bg-zinc-200 dark:bg-zinc-900 overflow-hidden rounded-[2px] cursor-pointer ${
                              isPicked ? 'ring-2 ring-sky-500 ring-offset-1 dark:ring-offset-zinc-950' : ''
                            }`}
                          >
                            {item.kind === 'image' && item.imageUrl ? (
                              <img
                                src={item.imageUrl}
                                alt={item.name}
                                referrerPolicy="no-referrer"
                                loading="lazy"
                                className="w-full h-full object-cover transition-transform duration-200 ease-[cubic-bezier(0.16,1,0.3,1)] group-hover:scale-[1.05]"
                              />
                            ) : item.kind === 'video' && item.videoUrl ? (
                              <>
                                <video
                                  src={item.videoUrl}
                                  muted
                                  playsInline
                                  preload="metadata"
                                  className="w-full h-full object-cover bg-black transition-transform duration-200 ease-[cubic-bezier(0.16,1,0.3,1)] group-hover:scale-[1.05]"
                                />
                                <div className="absolute bottom-1.5 right-1.5 px-1.5 py-0.5 rounded-full bg-black/65 text-white text-[9px] font-semibold flex items-center gap-0.5 backdrop-blur-sm">
                                  <Play size={8} fill="currentColor" />
                                  Video
                                </div>
                              </>
                            ) : null}

                            {isFav && (
                              <span
                                aria-label="Favorite"
                                className="absolute bottom-1.5 left-1.5 text-white drop-shadow-[0_1px_3px_rgba(0,0,0,0.85)]"
                              >
                                <Heart size={12} fill="currentColor" className="text-rose-500" />
                              </span>
                            )}

                            {gallerySelectMode && (
                              <span
                                className={`absolute top-1.5 right-1.5 w-5 h-5 rounded-full border flex items-center justify-center shadow ${
                                  isPicked
                                    ? 'bg-sky-500 border-white text-white'
                                    : 'bg-black/35 border-white/80 text-transparent'
                                }`}
                              >
                                <Check size={11} strokeWidth={3} />
                              </span>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </section>
                ))
              )}
            </div>
          </div>
        ) : (
          /* Classic File Workspace / Adaptive Preview Split */
          <div className="flex-1 flex flex-col @md:flex-row min-h-0 overflow-y-auto @md:overflow-hidden">
            <div className="flex-1 min-h-[160px] @md:min-h-0 overflow-y-auto p-3">
              {visibleItems.length === 0 ? (
                <div className="h-full min-h-[200px] flex flex-col items-center justify-center text-center p-6 border border-dashed border-zinc-300 dark:border-zinc-800 rounded-[2px]">
                  <Folder size={28} className="text-zinc-400 mb-2" />
                  <p className="text-sm font-medium text-zinc-700 dark:text-zinc-300">
                    {viewingTrash
                      ? 'Trash is empty'
                      : searchQuery
                        ? 'No matching files'
                        : currentFolderId
                          ? 'This folder is empty'
                          : 'Your drive is empty'}
                  </p>
                  <p className="text-xs text-zinc-500 mt-1 mb-4 max-w-xs">
                    {viewingTrash
                      ? 'Deleted items appear here before permanent removal.'
                      : 'No preloaded files or images. Create a folder, write a Markdown note, or upload your own files.'}
                  </p>
                  {!viewingTrash && (
                    <div className="flex flex-wrap items-center justify-center gap-2">
                      <button
                        type="button"
                        onClick={handleCreateFolder}
                        className="px-3 py-1.5 text-xs font-medium border border-zinc-300 dark:border-zinc-700 hover:border-amber-500 rounded-[2px] flex items-center gap-1.5 cursor-pointer"
                      >
                        <FolderPlus size={13} />
                        New Folder
                      </button>
                      <button
                        type="button"
                        onClick={handleCreateNote}
                        className="px-3 py-1.5 text-xs font-semibold bg-amber-500 hover:bg-amber-400 text-zinc-950 rounded-[2px] flex items-center gap-1.5 cursor-pointer"
                      >
                        <FilePlus2 size={13} />
                        New Note
                      </button>
                      <button
                        type="button"
                        onClick={() => uploadInputRef.current?.click()}
                        className="px-3 py-1.5 text-xs font-medium border border-zinc-300 dark:border-zinc-700 hover:border-amber-500 rounded-[2px] flex items-center gap-1.5 cursor-pointer"
                      >
                        <Upload size={13} />
                        Upload
                      </button>
                    </div>
                  )}
                </div>
              ) : viewMode === 'grid' ? (
                <div className="grid grid-cols-2 @sm:grid-cols-3 @lg:grid-cols-4 gap-2.5">
                  {visibleItems.map((item) => {
                    const isSelected = selectedId === item.id;
                    const isDrop = dropTargetId === item.id && item.kind === 'folder';
                    return (
                      <div
                        key={item.id}
                        draggable
                        onDragStart={() => setDraggedItemId(item.id)}
                        onDragOver={(e) => {
                          if (item.kind === 'folder' && draggedItemId !== item.id) {
                            e.preventDefault();
                            setDropTargetId(item.id);
                          }
                        }}
                        onDragLeave={() => setDropTargetId(null)}
                        onDrop={(e) => {
                          e.preventDefault();
                          setDropTargetId(null);
                          if (item.kind === 'folder' && draggedItemId && draggedItemId !== item.id) {
                            handleMoveToFolder(draggedItemId, item.id);
                            setDraggedItemId(null);
                          }
                        }}
                        onClick={() => setSelectedId(item.id)}
                        onDoubleClick={() => handleOpenItem(item)}
                        className={`gpu-interactive group p-2.5 border rounded-[2px] flex flex-col gap-2 cursor-pointer transition-colors ${
                          isDrop
                            ? 'border-amber-500 bg-amber-500/15'
                            : isSelected
                              ? 'border-amber-500 bg-amber-500/5'
                              : 'border-zinc-200 dark:border-zinc-800 bg-zinc-50/70 dark:bg-zinc-950/60 hover:border-zinc-400 dark:hover:border-zinc-600'
                        }`}
                      >
                        <div className="h-20 flex items-center justify-center bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 overflow-hidden">
                          {item.kind === 'image' && item.imageUrl ? (
                            <img
                              src={item.imageUrl}
                              alt={item.name}
                              referrerPolicy="no-referrer"
                              className="w-full h-full object-cover"
                            />
                          ) : item.kind === 'video' && item.videoUrl ? (
                            <video
                              src={item.videoUrl}
                              muted
                              playsInline
                              preload="metadata"
                              className="w-full h-full object-cover bg-black"
                            />
                          ) : (
                            renderIcon(item.kind, 28)
                          )}
                        </div>
                        <div className="min-w-0">
                          {renamingId === item.id ? (
                            <input
                              autoFocus
                              value={renameDraft}
                              onChange={(e) => setRenameDraft(e.target.value)}
                              onBlur={commitRename}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') commitRename();
                                if (e.key === 'Escape') setRenamingId(null);
                              }}
                              className="w-full px-1 py-0.5 text-xs border border-amber-500 bg-white dark:bg-zinc-900 rounded-[1px] focus:outline-none"
                            />
                          ) : (
                            <div className="text-xs font-medium truncate">{item.name}</div>
                          )}
                          <div className="text-[11px] font-mono tabular-nums text-zinc-500 mt-0.5 truncate">
                            {item.kind === 'folder' ? 'Folder' : formatBytes(item.sizeBytes)} ·{' '}
                            {formatShortDate(item.updatedAt)}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              ) : (
                <div className="border border-zinc-200 dark:border-zinc-800 rounded-[2px] divide-y divide-zinc-200 dark:divide-zinc-800">
                  {visibleItems.map((item) => {
                    const isSelected = selectedId === item.id;
                    return (
                      <div
                        key={item.id}
                        draggable
                        onDragStart={() => setDraggedItemId(item.id)}
                        onDragOver={(e) => {
                          if (item.kind === 'folder' && draggedItemId !== item.id) {
                            e.preventDefault();
                            setDropTargetId(item.id);
                          }
                        }}
                        onDragLeave={() => setDropTargetId(null)}
                        onDrop={(e) => {
                          e.preventDefault();
                          setDropTargetId(null);
                          if (item.kind === 'folder' && draggedItemId && draggedItemId !== item.id) {
                            handleMoveToFolder(draggedItemId, item.id);
                            setDraggedItemId(null);
                          }
                        }}
                        onClick={() => setSelectedId(item.id)}
                        onDoubleClick={() => handleOpenItem(item)}
                        className={`h-10 px-3 flex items-center justify-between gap-4 text-xs cursor-pointer ${
                          isSelected
                            ? 'bg-amber-500/10 text-zinc-900 dark:text-zinc-100'
                            : 'hover:bg-zinc-50 dark:hover:bg-zinc-800/50'
                        }`}
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          {renderIcon(item.kind, 16)}
                          <span className="font-medium truncate">{item.name}</span>
                        </div>
                        <div className="flex items-center gap-4 @sm:gap-6 font-mono tabular-nums text-zinc-500 shrink-0">
                          <span>{item.kind === 'folder' ? '—' : formatBytes(item.sizeBytes)}</span>
                          <span className="hidden @sm:inline">{formatShortDate(item.updatedAt)}</span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Right Context Inspector or File Editor (stacks below on compact windows) */}
            {openedFile ? (
              <div className="w-full @md:w-72 @lg:w-80 h-56 @md:h-auto border-t @md:border-t-0 @md:border-l border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-950 flex flex-col shrink-0">
                <div className="h-10 px-3 border-b border-zinc-200 dark:border-zinc-800 flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold truncate">{openedFile.name}</span>
                  <div className="flex items-center gap-1">
                    {openedFile.kind !== 'image' && openedFile.kind !== 'video' && (
                      <button
                        type="button"
                        onClick={handleSaveEditor}
                        title="Save changes"
                        className="px-2 py-1 text-[11px] font-medium bg-amber-500 text-zinc-950 rounded-[2px] flex items-center gap-1 cursor-pointer"
                      >
                        <Save size={11} />
                        Save
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setOpenedFileId(null)}
                      aria-label="Close preview"
                      className="w-6 h-6 flex items-center justify-center hover:bg-zinc-200 dark:hover:bg-zinc-800 rounded-[2px] cursor-pointer"
                    >
                      <X size={13} />
                    </button>
                  </div>
                </div>
                {openedFile.kind === 'image' && openedFile.imageUrl ? (
                  <div className="p-3 flex-1 flex flex-col gap-3 overflow-y-auto">
                    <div className="border border-zinc-300 dark:border-zinc-800 bg-black">
                      <img
                        src={openedFile.imageUrl}
                        alt={openedFile.name}
                        referrerPolicy="no-referrer"
                        className="w-full h-auto object-contain max-h-64"
                      />
                    </div>
                    <div className="text-xs space-y-1 font-mono tabular-nums text-zinc-500">
                      <div>Size: {formatBytes(openedFile.sizeBytes)}</div>
                      <div>Updated: {formatShortDate(openedFile.updatedAt)}</div>
                    </div>
                  </div>
                ) : openedFile.kind === 'video' && openedFile.videoUrl ? (
                  <div className="p-3 flex-1 flex flex-col gap-3 overflow-y-auto">
                    <div className="border border-zinc-300 dark:border-zinc-800 bg-black">
                      <video
                        src={openedFile.videoUrl}
                        controls
                        autoPlay
                        playsInline
                        className="w-full h-auto max-h-64 bg-black"
                      />
                    </div>
                    <div className="text-xs space-y-1 font-mono tabular-nums text-zinc-500">
                      <div>Size: {formatBytes(openedFile.sizeBytes)}</div>
                      <div>Updated: {formatShortDate(openedFile.updatedAt)}</div>
                    </div>
                  </div>
                ) : (
                  <textarea
                    value={editorDraft}
                    onChange={(e) => setEditorDraft(e.target.value)}
                    spellCheck={false}
                    className="flex-1 p-3 text-xs font-mono leading-relaxed bg-white dark:bg-zinc-900 focus:outline-none resize-none"
                  />
                )}
              </div>
            ) : selectedFile ? (
              <div className="w-full @md:w-52 @lg:w-56 max-h-48 @md:max-h-none overflow-y-auto border-t @md:border-t-0 @md:border-l border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-950 p-3 flex flex-col justify-between gap-3 shrink-0">
                <div className="space-y-3">
                  <div className="hidden @md:flex p-4 border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 items-center justify-center">
                    {selectedFile.kind === 'image' && selectedFile.imageUrl ? (
                      <img
                        src={selectedFile.imageUrl}
                        alt={selectedFile.name}
                        referrerPolicy="no-referrer"
                        className="w-full h-24 object-cover"
                      />
                    ) : selectedFile.kind === 'video' && selectedFile.videoUrl ? (
                      <video
                        src={selectedFile.videoUrl}
                        muted
                        playsInline
                        preload="metadata"
                        className="w-full h-24 object-cover bg-black"
                      />
                    ) : (
                      renderIcon(selectedFile.kind, 32)
                    )}
                  </div>
                  <div>
                    <div className="text-xs font-semibold break-words">{selectedFile.name}</div>
                    <div className="text-[11px] font-mono tabular-nums text-zinc-500 mt-1">
                      {selectedFile.kind === 'folder' ? 'Folder' : formatBytes(selectedFile.sizeBytes)} ·{' '}
                      {formatShortDate(selectedFile.updatedAt)}
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-2 @md:grid-cols-1 gap-1.5 pt-2 @md:pt-3 border-t border-zinc-200 dark:border-zinc-800">
                  <button
                    type="button"
                    onClick={() => handleOpenItem(selectedFile)}
                    className="py-1.5 text-xs font-medium bg-amber-500 text-zinc-950 rounded-[2px] cursor-pointer"
                  >
                    Open
                  </button>
                  {!selectedFile.trashed ? (
                    <>
                      <button
                        type="button"
                        onClick={() => {
                          setRenamingId(selectedFile.id);
                          setRenameDraft(selectedFile.name);
                        }}
                        className="py-1.5 text-xs font-medium border border-zinc-300 dark:border-zinc-800 hover:border-amber-500 rounded-[2px] flex items-center justify-center gap-1.5 cursor-pointer"
                      >
                        <Pencil size={12} />
                        Rename
                      </button>
                      <button
                        type="button"
                        onClick={() => handleMoveToTrash(selectedFile.id)}
                        className="py-1.5 text-xs font-medium border border-red-500/40 text-red-500 hover:bg-red-500/10 rounded-[2px] flex items-center justify-center gap-1.5 cursor-pointer"
                      >
                        <Trash2 size={12} />
                        Trash
                      </button>
                    </>
                  ) : (
                    <>
                      <button
                        type="button"
                        onClick={() => handleRestore(selectedFile.id)}
                        className="py-1.5 text-xs font-medium border border-emerald-500/50 text-emerald-500 hover:bg-emerald-500/10 rounded-[2px] cursor-pointer"
                      >
                        Restore
                      </button>
                      <button
                        type="button"
                        onClick={() => handlePermanentDelete(selectedFile.id)}
                        className="py-1.5 text-xs font-medium bg-red-600 text-white rounded-[2px] cursor-pointer"
                      >
                        Delete Forever
                      </button>
                    </>
                  )}
                </div>
              </div>
            ) : null}
          </div>
        )}
      </div>

      {/* iOS Full-Screen Lightbox Overlay */}
      {lightboxItem && (
        <div
          onTouchStart={(e) => {
            touchStartXRef.current = e.touches[0]?.clientX ?? null;
          }}
          onTouchEnd={(e) => {
            if (touchStartXRef.current === null) return;
            const endX = e.changedTouches[0]?.clientX ?? touchStartXRef.current;
            const dx = endX - touchStartXRef.current;
            touchStartXRef.current = null;
            if (dx > 48 && lightboxIndex > 0) {
              setLightboxItemId(filteredGalleryItems[lightboxIndex - 1].id);
              setLightboxZoomed(false);
            } else if (dx < -48 && lightboxIndex < filteredGalleryItems.length - 1) {
              setLightboxItemId(filteredGalleryItems[lightboxIndex + 1].id);
              setLightboxZoomed(false);
            }
          }}
          className="anim-120-fade absolute inset-0 z-30 bg-black/95 backdrop-blur-xl text-white flex flex-col select-none"
        >
          {/* Lightbox Header */}
          <div className="h-12 px-3 bg-gradient-to-b from-black/80 to-transparent flex items-center justify-between gap-2 shrink-0 overflow-x-auto">
            <button
              type="button"
              onClick={() => {
                setLightboxItemId(null);
                setLightboxZoomed(false);
                setShowLightboxInfo(false);
              }}
              className="h-8 px-2.5 rounded-full bg-white/10 hover:bg-white/20 flex items-center gap-1 text-xs font-semibold cursor-pointer shrink-0 whitespace-nowrap"
            >
              <ChevronLeft size={15} />
              Photos
            </button>

            <div className="text-center min-w-0">
              <div className="text-xs font-semibold truncate">{lightboxItem.name}</div>
              <div className="text-[10px] text-zinc-400">
                {formatGalleryTimestamp(lightboxItem.updatedAt)}
              </div>
            </div>

            <div className="flex items-center gap-1 shrink-0">
              {lightboxItem.kind === 'image' && (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      setLightboxZoomed(false);
                      setShowLightboxInfo(false);
                      setEditingPhotoId(lightboxItem.id);
                    }}
                    title="Edit Photo"
                    className="h-8 px-2.5 rounded-full bg-sky-500 hover:bg-sky-400 text-white text-xs font-semibold flex items-center gap-1 cursor-pointer mr-0.5"
                  >
                    <Pencil size={12} />
                    Edit
                  </button>
                  <button
                    type="button"
                    onClick={() => setLightboxZoomed((z) => !z)}
                    title={lightboxZoomed ? 'Zoom out' : 'Zoom in'}
                    className="w-8 h-8 rounded-full bg-white/10 hover:bg-white/20 flex items-center justify-center cursor-pointer"
                  >
                    {lightboxZoomed ? <ZoomOut size={14} /> : <ZoomIn size={14} />}
                  </button>
                </>
              )}
              <button
                type="button"
                onClick={() => setShowLightboxInfo((v) => !v)}
                title="Media info"
                className={`w-8 h-8 rounded-full flex items-center justify-center cursor-pointer ${
                  showLightboxInfo ? 'bg-sky-500 text-white' : 'bg-white/10 hover:bg-white/20'
                }`}
              >
                <Info size={14} />
              </button>
              <button
                type="button"
                onClick={() => toggleFavorite(lightboxItem.id)}
                title="Favorite"
                className="w-8 h-8 rounded-full bg-white/10 hover:bg-white/20 flex items-center justify-center cursor-pointer"
              >
                <Heart
                  size={14}
                  fill={favoriteSet.has(lightboxItem.id) ? 'currentColor' : 'none'}
                  className={favoriteSet.has(lightboxItem.id) ? 'text-rose-500' : 'text-white'}
                />
              </button>
              <button
                type="button"
                onClick={() => handleDownloadMedia(lightboxItem)}
                title="Download"
                className="w-8 h-8 rounded-full bg-white/10 hover:bg-white/20 flex items-center justify-center cursor-pointer"
              >
                <Download size={14} />
              </button>
              <button
                type="button"
                onClick={() => handleMoveToTrash(lightboxItem.id)}
                title="Move to Trash"
                className="w-8 h-8 rounded-full bg-white/10 hover:bg-red-600 flex items-center justify-center cursor-pointer"
              >
                <Trash2 size={14} />
              </button>
            </div>
          </div>

          {/* Center Media Stage */}
          <div className="flex-1 min-h-0 relative flex items-center justify-center overflow-hidden p-2 @sm:p-4">
            {lightboxIndex > 0 && (
              <button
                type="button"
                onClick={() => {
                  setLightboxItemId(filteredGalleryItems[lightboxIndex - 1].id);
                  setLightboxZoomed(false);
                }}
                aria-label="Previous photo"
                className="hidden @sm:flex absolute left-3 z-10 w-9 h-9 rounded-full bg-black/60 hover:bg-black/85 border border-white/15 items-center justify-center cursor-pointer"
              >
                <ChevronLeft size={18} />
              </button>
            )}

            {lightboxItem.kind === 'image' && lightboxItem.imageUrl ? (
              <img
                src={lightboxItem.imageUrl}
                alt={lightboxItem.name}
                referrerPolicy="no-referrer"
                onClick={() => setLightboxZoomed((z) => !z)}
                className={`gpu-120 max-w-full max-h-full object-contain transition-transform duration-200 ease-[cubic-bezier(0.16,1,0.3,1)] ${
                  lightboxZoomed ? 'scale-[1.85] cursor-zoom-out' : 'scale-100 cursor-zoom-in'
                }`}
              />
            ) : lightboxItem.kind === 'video' && lightboxItem.videoUrl ? (
              <video
                key={lightboxItem.id}
                src={lightboxItem.videoUrl}
                controls
                autoPlay
                playsInline
                className="max-w-full max-h-full rounded-[2px] bg-black"
              />
            ) : null}

            {lightboxIndex < filteredGalleryItems.length - 1 && (
              <button
                type="button"
                onClick={() => {
                  setLightboxItemId(filteredGalleryItems[lightboxIndex + 1].id);
                  setLightboxZoomed(false);
                }}
                aria-label="Next photo"
                className="hidden @sm:flex absolute right-3 z-10 w-9 h-9 rounded-full bg-black/60 hover:bg-black/85 border border-white/15 items-center justify-center cursor-pointer"
              >
                <ChevronRight size={18} />
              </button>
            )}

            {/* Info Sheet Overlay */}
            {showLightboxInfo && (
              <div className="anim-120-pop absolute bottom-3 right-3 w-64 p-3 rounded-lg bg-zinc-900/95 border border-white/15 backdrop-blur-md text-xs space-y-1.5 shadow-2xl">
                <div className="font-bold text-white truncate">{lightboxItem.name}</div>
                <div className="text-[11px] text-zinc-400">
                  Type: {lightboxItem.mimeType || lightboxItem.kind}
                </div>
                <div className="text-[11px] text-zinc-400 font-mono tabular-nums">
                  Size: {formatBytes(lightboxItem.sizeBytes)}
                </div>
                <div className="text-[11px] text-zinc-400">
                  Saved: {formatGalleryTimestamp(lightboxItem.updatedAt)}
                </div>
              </div>
            )}
          </div>

          {/* iOS Bottom Filmstrip Scrubber */}
          <div className="h-16 px-3 py-2 bg-black/80 border-t border-white/10 overflow-x-auto shrink-0">
            <div className="h-full w-max mx-auto flex items-center gap-1">
              {filteredGalleryItems.map((thumb) => {
                const active = thumb.id === lightboxItem.id;
                return (
                  <button
                    key={thumb.id}
                    type="button"
                    onClick={() => {
                      setLightboxItemId(thumb.id);
                      setLightboxZoomed(false);
                    }}
                    className={`gpu-120 relative h-11 shrink-0 overflow-hidden rounded-[2px] transition-transform duration-150 cursor-pointer ${
                      active ? 'w-11 ring-2 ring-white mx-1 scale-105' : 'w-8 opacity-55 hover:opacity-90'
                    }`}
                  >
                    {thumb.kind === 'image' && thumb.imageUrl ? (
                      <img
                        src={thumb.imageUrl}
                        alt={thumb.name}
                        referrerPolicy="no-referrer"
                        className="w-full h-full object-cover"
                      />
                    ) : thumb.kind === 'video' && thumb.videoUrl ? (
                      <video
                        src={thumb.videoUrl}
                        muted
                        playsInline
                        preload="metadata"
                        className="w-full h-full object-cover bg-zinc-800"
                      />
                    ) : null}
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* Gallery Canvas Photo Editor Overlay */}
      {editingPhotoId && (() => {
        const target = files.find((f) => f.id === editingPhotoId);
        if (!target || target.kind !== 'image') return null;
        return (
          <GalleryPhotoEditor
            item={target}
            onCancel={() => setEditingPhotoId(null)}
            onSaveResult={(blob, mode) => handleSaveEditedPhoto(target, blob, mode)}
          />
        );
      })()}
    </div>
  );
}

