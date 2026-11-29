import React, { useCallback, useEffect, useState } from 'react';
import { User } from 'firebase/auth';
import {
  Bookmark,
  Calendar,
  Check,
  CheckSquare,
  ExternalLink,
  FileSpreadsheet,
  FileText,
  Film,
  FolderOpen,
  GraduationCap,
  HardDrive,
  ListChecks,
  LogOut,
  Mail,
  MessageSquare,
  Palette,
  Pin,
  Plus,
  RefreshCw,
  Search,
  Send,
  StickyNote,
  Trash2,
  Video,
} from 'lucide-react';
import {
  getAccessToken,
  getFirebaseIdToken,
  googleSignIn,
  initAuth,
  logout,
} from '../../lib/firebase';
import {
  ConfirmActionModal,
  PendingConfirmation,
} from '../workspace/ConfirmActionModal';
import { GoogleSignInButton } from '../workspace/GoogleSignInButton';

type WorkspaceService =
  | 'drive'
  | 'docs'
  | 'sheets'
  | 'gmail'
  | 'calendar'
  | 'tasks'
  | 'chat'
  | 'forms'
  | 'meet'
  | 'classroom'
  | 'keep'
  | 'pins';

interface DriveFile {
  id: string;
  name: string;
  mimeType: string;
  size?: string;
  modifiedTime?: string;
  webViewLink?: string;
}

interface GmailMessageSummary {
  id: string;
  subject: string;
  from: string;
  snippet: string;
  date: string;
}

interface CalendarEventItem {
  id: string;
  summary: string;
  start?: { dateTime?: string; date?: string };
  end?: { dateTime?: string; date?: string };
  htmlLink?: string;
  location?: string;
}

interface TaskListItem {
  id: string;
  title: string;
}

interface TaskEntry {
  id: string;
  title: string;
  status: 'needsAction' | 'completed';
  due?: string;
}

interface ChatSpace {
  name: string;
  displayName?: string;
  spaceType?: string;
}

interface ChatMessage {
  name: string;
  text?: string;
  createTime?: string;
  sender?: { displayName?: string; type?: string };
}

interface ClassroomCourse {
  id: string;
  name: string;
  section?: string;
  alternateLink?: string;
}

interface MeetSpace {
  name: string;
  meetingUri?: string;
  meetingCode?: string;
}

interface WorkspacePin {
  id: number;
  service: string;
  resourceId: string;
  title: string;
  url: string | null;
  note: string | null;
  createdAt: string;
}

interface GooglePickerDocument {
  id: string;
  name: string;
  mimeType?: string;
  url?: string;
}

interface GooglePickerData {
  action: string;
  docs?: GooglePickerDocument[];
}

declare global {
  interface Window {
    gapi?: {
      load: (api: string, cb: () => void) => void;
    };
    google?: {
      picker?: {
        PickerBuilder: new () => {
          addView: (view: unknown) => any;
          setOAuthToken: (token: string) => any;
          setCallback: (cb: (data: GooglePickerData) => void) => any;
          setOrigin: (origin: string) => any;
          build: () => { setVisible: (visible: boolean) => void };
        };
        ViewId: { DOCS: unknown };
        Action: { PICKED: string };
      };
    };
  }
}

const SERVICES: Array<{ id: WorkspaceService; label: string; icon: React.ReactNode }> = [
  { id: 'drive', label: 'Drive & Picker', icon: <HardDrive size={14} /> },
  { id: 'docs', label: 'Docs', icon: <FileText size={14} /> },
  { id: 'sheets', label: 'Sheets', icon: <FileSpreadsheet size={14} /> },
  { id: 'gmail', label: 'Gmail', icon: <Mail size={14} /> },
  { id: 'calendar', label: 'Calendar', icon: <Calendar size={14} /> },
  { id: 'tasks', label: 'Tasks', icon: <CheckSquare size={14} /> },
  { id: 'chat', label: 'Chat', icon: <MessageSquare size={14} /> },
  { id: 'forms', label: 'Forms', icon: <ListChecks size={14} /> },
  { id: 'meet', label: 'Meet', icon: <Video size={14} /> },
  { id: 'classroom', label: 'Classroom', icon: <GraduationCap size={14} /> },
  { id: 'keep', label: 'Keep Notes', icon: <StickyNote size={14} /> },
  { id: 'pins', label: 'Saved Pins', icon: <Pin size={14} /> },
];

function encodeBase64Url(str: string): string {
  const bytes = new TextEncoder().encode(str);
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

interface GoogleWorkspaceAppProps {
  activeWallpaper?: string;
  onSetLiveWallpaper?: (file: {
    id: string;
    name: string;
    mimeType?: string;
    size?: string | number;
    modifiedTime?: string;
  }) => Promise<void>;
  onOpenThemes?: () => void;
}

function isVideoDriveFile(mimeType?: string, name?: string): boolean {
  return Boolean(
    (mimeType && mimeType.toLowerCase().startsWith('video/')) ||
      (name && /\.(mp4|webm|mov|m4v)$/i.test(name))
  );
}

export function GoogleWorkspaceApp({
  activeWallpaper,
  onSetLiveWallpaper,
  onOpenThemes,
}: GoogleWorkspaceAppProps) {
  const [user, setUser] = useState<User | null>(null);
  const [needsAuth, setNeedsAuth] = useState(true);
  const [isLoggingIn, setIsLoggingIn] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  const [activeService, setActiveService] = useState<WorkspaceService>('drive');
  const [loading, setLoading] = useState(false);
  const [settingWallpaperId, setSettingWallpaperId] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);

  // Confirmation modal state
  const [pendingAction, setPendingAction] = useState<PendingConfirmation | null>(null);
  const [confirmBusy, setConfirmBusy] = useState(false);

  // Cloud SQL Pins
  const [pins, setPins] = useState<WorkspacePin[]>([]);

  // Drive & Picker
  const [driveFiles, setDriveFiles] = useState<DriveFile[]>([]);
  const [driveQuery, setDriveQuery] = useState('');
  const [driveVideosOnly, setDriveVideosOnly] = useState(false);
  const [pickedFile, setPickedFile] = useState<GooglePickerDocument | null>(null);

  // Docs
  const [docsList, setDocsList] = useState<DriveFile[]>([]);
  const [selectedDocId, setSelectedDocId] = useState<string | null>(null);
  const [docTitle, setDocTitle] = useState('');
  const [docBodyText, setDocBodyText] = useState('');
  const [newDocTitle, setNewDocTitle] = useState('');
  const [docAppendText, setDocAppendText] = useState('');

  // Sheets
  const [sheetsList, setSheetsList] = useState<DriveFile[]>([]);
  const [selectedSheetId, setSelectedSheetId] = useState<string | null>(null);
  const [sheetTabs, setSheetTabs] = useState<string[]>([]);
  const [activeSheetTab, setActiveSheetTab] = useState<string>('');
  const [sheetRows, setSheetRows] = useState<string[][]>([]);
  const [appendRowInput, setAppendRowInput] = useState('');

  // Gmail
  const [emails, setEmails] = useState<GmailMessageSummary[]>([]);
  const [composeTo, setComposeTo] = useState('');
  const [composeSubject, setComposeSubject] = useState('');
  const [composeBody, setComposeBody] = useState('');

  // Calendar
  const [events, setEvents] = useState<CalendarEventItem[]>([]);
  const [eventTitle, setEventTitle] = useState('');
  const [eventStart, setEventStart] = useState(() => {
    const d = new Date(Date.now() + 3600000);
    return d.toISOString().slice(0, 16);
  });

  // Tasks
  const [taskLists, setTaskLists] = useState<TaskListItem[]>([]);
  const [selectedTaskListId, setSelectedTaskListId] = useState<string>('@default');
  const [tasks, setTasks] = useState<TaskEntry[]>([]);
  const [newTaskTitle, setNewTaskTitle] = useState('');

  // Chat
  const [chatSpaces, setChatSpaces] = useState<ChatSpace[]>([]);
  const [selectedSpace, setSelectedSpace] = useState<string>('');
  const [chatMessages, setChatMessages] = useState<ChatMessage[]>([]);
  const [chatInput, setChatInput] = useState('');
  const [chatSetupNotice, setChatSetupNotice] = useState<string | null>(null);

  // Forms
  const [formsList, setFormsList] = useState<DriveFile[]>([]);
  const [selectedFormTitle, setSelectedFormTitle] = useState('');
  const [formQuestions, setFormQuestions] = useState<string[]>([]);
  const [formResponseCount, setFormResponseCount] = useState<number>(0);
  const [newFormTitle, setNewFormTitle] = useState('');

  // Meet
  const [meetSpaces, setMeetSpaces] = useState<MeetSpace[]>([]);

  // Classroom
  const [courses, setCourses] = useState<ClassroomCourse[]>([]);
  const [selectedCourseId, setSelectedCourseId] = useState<string | null>(null);
  const [announcements, setAnnouncements] = useState<Array<{ id: string; text?: string; creationTime?: string }>>([]);
  const [announcementDraft, setAnnouncementDraft] = useState('');

  const loadPinsFromBackend = useCallback(async () => {
    try {
      const idToken = await getFirebaseIdToken();
      if (!idToken) return;
      const res = await fetch('/api/workspace/pins', {
        headers: { Authorization: `Bearer ${idToken}` },
      });
      if (res.ok) {
        const data = await res.json();
        setPins(data.pins ?? []);
      }
    } catch {
      // ignore backend pin fetch failure
    }
  }, []);

  const loadPreferencesFromBackend = useCallback(async () => {
    try {
      const idToken = await getFirebaseIdToken();
      if (!idToken) return;
      const res = await fetch('/api/workspace/preferences', {
        headers: { Authorization: `Bearer ${idToken}` },
      });
      if (res.ok) {
        const data = await res.json();
        const pref = data.preferences?.defaultService as WorkspaceService | undefined;
        if (pref && SERVICES.some((s) => s.id === pref)) {
          setActiveService(pref);
        }
      }
    } catch {
      // ignore preference fetch error
    }
  }, []);

  useEffect(() => {
    const unsub = initAuth(
      (authedUser) => {
        setUser(authedUser);
        setNeedsAuth(false);
        void loadPinsFromBackend();
        void loadPreferencesFromBackend();
      },
      () => {
        setUser(null);
        setNeedsAuth(true);
      }
    );
    return () => unsub();
  }, [loadPinsFromBackend, loadPreferencesFromBackend]);

  const handleLogin = async () => {
    setIsLoggingIn(true);
    setAuthError(null);
    try {
      const res = await googleSignIn();
      if (res) {
        setUser(res.user);
        setNeedsAuth(false);
        await loadPinsFromBackend();
        await loadPreferencesFromBackend();
      }
    } catch (err: unknown) {
      setAuthError(
        err instanceof Error ? err.message : 'Unable to sign in with Google.'
      );
    } finally {
      setIsLoggingIn(false);
    }
  };

  const handleSignOut = async () => {
    await logout();
    setUser(null);
    setNeedsAuth(true);
    setPins([]);
  };

  const requireToken = useCallback((): string | null => {
    const token = getAccessToken();
    if (!token) {
      setNeedsAuth(true);
      return null;
    }
    return token;
  }, []);

  const ensureGoogleOk = useCallback(
    async (res: Response, fallbackMsg: string) => {
      if (res.status === 401) {
        setNeedsAuth(true);
        setAuthError('Google session expired. Please sign in with Google again.');
        throw new Error('Google session expired. Please sign in again.');
      }
      if (!res.ok) {
        let message = fallbackMsg;
        try {
          const data = await res.json();
          if (data?.error?.message) {
            message = data.error.message;
          }
        } catch {
          // ignore JSON parse failure
        }
        throw new Error(message);
      }
    },
    []
  );

  const fetchServiceData = useCallback(
    async (service: WorkspaceService) => {
      setErrorBanner(null);
      setChatSetupNotice(null);
      if (service === 'keep') return;
      if (service === 'pins') {
        await loadPinsFromBackend();
        return;
      }

      const token = requireToken();
      if (!token) return;

      setLoading(true);
      try {
        if (service === 'drive') {
          const clauses: string[] = ['trashed = false'];
          if (driveVideosOnly) {
            clauses.push(
              "(mimeType contains 'video/' or name contains '.mp4' or name contains '.webm' or name contains '.mov')"
            );
          }
          if (driveQuery.trim()) {
            clauses.push(`name contains '${driveQuery.trim().replace(/'/g, "\\'")}'`);
          }
          const q = clauses.join(' and ');
          const res = await fetch(
            `https://www.googleapis.com/drive/v3/files?pageSize=50&includeItemsFromAllDrives=true&supportsAllDrives=true&orderBy=modifiedTime%20desc&q=${encodeURIComponent(
              q
            )}&fields=files(id,name,mimeType,size,modifiedTime,webViewLink)`,
            { headers: { Authorization: `Bearer ${token}` } }
          );
          await ensureGoogleOk(res, 'Failed to list Drive files.');
          const data = await res.json();
          setDriveFiles(data.files ?? []);
        } else if (service === 'docs') {
          const q = "mimeType='application/vnd.google-apps.document' and trashed = false";
          const res = await fetch(
            `https://www.googleapis.com/drive/v3/files?pageSize=15&q=${encodeURIComponent(
              q
            )}&fields=files(id,name,mimeType,modifiedTime,webViewLink)`,
            { headers: { Authorization: `Bearer ${token}` } }
          );
          await ensureGoogleOk(res, 'Failed to load Docs.');
          const data = await res.json();
          setDocsList(data.files ?? []);
        } else if (service === 'sheets') {
          const q = "mimeType='application/vnd.google-apps.spreadsheet' and trashed = false";
          const res = await fetch(
            `https://www.googleapis.com/drive/v3/files?pageSize=15&q=${encodeURIComponent(
              q
            )}&fields=files(id,name,mimeType,modifiedTime,webViewLink)`,
            { headers: { Authorization: `Bearer ${token}` } }
          );
          await ensureGoogleOk(res, 'Failed to load Sheets.');
          const data = await res.json();
          setSheetsList(data.files ?? []);
        } else if (service === 'gmail') {
          const listRes = await fetch(
            'https://gmail.googleapis.com/gmail/v1/users/me/messages?maxResults=10',
            { headers: { Authorization: `Bearer ${token}` } }
          );
          await ensureGoogleOk(listRes, 'Failed to load Gmail.');
          const listData = await listRes.json();
          const ids: Array<{ id: string }> = listData.messages ?? [];
          const details = await Promise.all(
            ids.slice(0, 8).map(async (m) => {
              const msgRes = await fetch(
                `https://gmail.googleapis.com/gmail/v1/users/me/messages/${encodeURIComponent(
                  m.id
                )}?format=metadata&metadataHeaders=Subject&metadataHeaders=From&metadataHeaders=Date`,
                { headers: { Authorization: `Bearer ${token}` } }
              );
              if (!msgRes.ok) {
                return {
                  id: m.id,
                  subject: '(Unavailable)',
                  from: '',
                  date: '',
                  snippet: '',
                } satisfies GmailMessageSummary;
              }
              const msgData = await msgRes.json();
              const headers: Array<{ name: string; value: string }> =
                msgData.payload?.headers ?? [];
              const getHdr = (n: string) =>
                headers.find((h) => h.name.toLowerCase() === n.toLowerCase())?.value ?? '';
              return {
                id: m.id,
                subject: getHdr('Subject') || '(No Subject)',
                from: getHdr('From') || 'Unknown sender',
                date: getHdr('Date'),
                snippet: msgData.snippet ?? '',
              } satisfies GmailMessageSummary;
            })
          );
          setEmails(details);
        } else if (service === 'calendar') {
          const timeMin = new Date().toISOString();
          const res = await fetch(
            `https://www.googleapis.com/calendar/v3/calendars/primary/events?timeMin=${encodeURIComponent(
              timeMin
            )}&singleEvents=true&orderBy=startTime&maxResults=15`,
            { headers: { Authorization: `Bearer ${token}` } }
          );
          await ensureGoogleOk(res, 'Failed to load Calendar events.');
          const data = await res.json();
          setEvents(data.items ?? []);
        } else if (service === 'tasks') {
          const listsRes = await fetch(
            'https://tasks.googleapis.com/tasks/v1/users/@me/lists',
            { headers: { Authorization: `Bearer ${token}` } }
          );
          await ensureGoogleOk(listsRes, 'Failed to load task lists.');
          const listsData = await listsRes.json();
          const lists: TaskListItem[] = listsData.items ?? [];
          setTaskLists(lists);
          const targetId = lists[0]?.id ?? '@default';
          setSelectedTaskListId(targetId);

          const tasksRes = await fetch(
            `https://tasks.googleapis.com/tasks/v1/lists/${encodeURIComponent(targetId)}/tasks`,
            { headers: { Authorization: `Bearer ${token}` } }
          );
          await ensureGoogleOk(tasksRes, 'Failed to load tasks.');
          const tasksData = await tasksRes.json();
          setTasks(tasksData.items ?? []);
        } else if (service === 'chat') {
          const res = await fetch('https://chat.googleapis.com/v1/spaces', {
            headers: { Authorization: `Bearer ${token}` },
          });
          if (res.status === 401) {
            await ensureGoogleOk(res, 'Google session expired.');
            return;
          }
          const data = await res.json();
          if (!res.ok) {
            const msg = data.error?.message || 'Failed to load Google Chat.';
            if (res.status === 404 || res.status === 403) {
              setChatSetupNotice(
                `${msg} Google Chat requires a Business/Enterprise Workspace account and a one-time Chat app configuration in Cloud Console.`
              );
              setChatSpaces([]);
              return;
            }
            throw new Error(msg);
          }
          const spaces: ChatSpace[] = data.spaces ?? [];
          setChatSpaces(spaces);
          if (spaces[0]) {
            setSelectedSpace(spaces[0].name);
            const msgRes = await fetch(
              `https://chat.googleapis.com/v1/${spaces[0].name}/messages?pageSize=15`,
              { headers: { Authorization: `Bearer ${token}` } }
            );
            if (msgRes.ok) {
              const msgData = await msgRes.json();
              setChatMessages(msgData.messages ?? []);
            }
          }
        } else if (service === 'forms') {
          const q = "mimeType='application/vnd.google-apps.form' and trashed = false";
          const res = await fetch(
            `https://www.googleapis.com/drive/v3/files?pageSize=15&q=${encodeURIComponent(
              q
            )}&fields=files(id,name,mimeType,modifiedTime,webViewLink)`,
            { headers: { Authorization: `Bearer ${token}` } }
          );
          await ensureGoogleOk(res, 'Failed to list Forms.');
          const data = await res.json();
          setFormsList(data.files ?? []);
        } else if (service === 'meet') {
          const res = await fetch('https://meet.googleapis.com/v2/conferenceRecords?pageSize=10', {
            headers: { Authorization: `Bearer ${token}` },
          });
          if (res.status === 401) {
            await ensureGoogleOk(res, 'Google session expired.');
            return;
          }
          if (res.ok) {
            const data = await res.json();
            const records = (data.conferenceRecords ?? []).map(
              (r: { name: string; space?: string }) => ({
                name: r.space || r.name,
                meetingCode: r.name.split('/').pop(),
              })
            );
            if (records.length > 0) setMeetSpaces(records);
          }
        } else if (service === 'classroom') {
          const res = await fetch('https://classroom.googleapis.com/v1/courses?pageSize=15', {
            headers: { Authorization: `Bearer ${token}` },
          });
          await ensureGoogleOk(res, 'Failed to load Classroom courses.');
          const data = await res.json();
          setCourses(data.courses ?? []);
        }
      } catch (err: unknown) {
        setErrorBanner(err instanceof Error ? err.message : 'Workspace request failed.');
      } finally {
        setLoading(false);
      }
    },
    [driveQuery, driveVideosOnly, ensureGoogleOk, loadPinsFromBackend, requireToken]
  );

  const handleApplyLiveWallpaper = useCallback(
    async (file: {
      id: string;
      name: string;
      mimeType?: string;
      size?: string | number;
      modifiedTime?: string;
    }) => {
      if (!onSetLiveWallpaper) return;
      setSettingWallpaperId(file.id);
      setErrorBanner(null);
      try {
        await onSetLiveWallpaper(file);
        setStatusMessage(`Applied "${file.name}" as live wallpaper`);
      } catch (err: unknown) {
        setErrorBanner(
          err instanceof Error ? err.message : 'Failed to apply video live wallpaper.'
        );
      } finally {
        setSettingWallpaperId(null);
      }
    },
    [onSetLiveWallpaper]
  );

  useEffect(() => {
    if (!needsAuth) {
      void fetchServiceData(activeService);
    }
  }, [activeService, needsAuth, fetchServiceData]);

  const handleSwitchService = async (service: WorkspaceService) => {
    setActiveService(service);
    try {
      const idToken = await getFirebaseIdToken();
      if (idToken) {
        await fetch('/api/workspace/preferences', {
          method: 'PUT',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${idToken}`,
          },
          body: JSON.stringify({ defaultService: service }),
        });
      }
    } catch {
      // ignore preference save error
    }
  };

  const pinToCloudSql = async (
    service: string,
    resourceId: string,
    title: string,
    url?: string
  ) => {
    const appendLocalPin = () => {
      const localPin: WorkspacePin = {
        id: -Date.now(),
        service,
        resourceId,
        title,
        url: url ?? null,
        note: null,
        createdAt: new Date().toISOString(),
      };
      setPins((prev) => [localPin, ...prev]);
      setStatusMessage(`Pinned "${title}" to your Workspace.`);
      setTimeout(() => setStatusMessage(null), 2500);
    };

    try {
      const idToken = await getFirebaseIdToken();
      if (!idToken) {
        appendLocalPin();
        return;
      }
      const res = await fetch('/api/workspace/pins', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({ service, resourceId, title, url }),
      });
      if (res.ok) {
        const data = await res.json();
        setPins((prev) => [data.pin, ...prev]);
        setStatusMessage(`Pinned "${title}" to your Workspace.`);
        setTimeout(() => setStatusMessage(null), 2500);
      } else {
        appendLocalPin();
      }
    } catch {
      appendLocalPin();
    }
  };

  const removePinFromCloudSql = async (pinId: number) => {
    if (pinId < 0) {
      setPins((prev) => prev.filter((p) => p.id !== pinId));
      return;
    }
    try {
      const idToken = await getFirebaseIdToken();
      if (!idToken) {
        setPins((prev) => prev.filter((p) => p.id !== pinId));
        return;
      }
      const res = await fetch(`/api/workspace/pins/${pinId}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${idToken}` },
      });
      if (res.ok || res.status === 503 || res.status === 404) {
        setPins((prev) => prev.filter((p) => p.id !== pinId));
      }
    } catch {
      setPins((prev) => prev.filter((p) => p.id !== pinId));
    }
  };

  const launchGooglePicker = () => {
    const token = requireToken();
    if (!token) return;

    const openPicker = () => {
      if (!window.gapi) return;
      window.gapi.load('picker', () => {
        if (!window.google?.picker) return;
        const ancestorOrigins = (window.location as unknown as { ancestorOrigins?: DOMStringList })
          .ancestorOrigins;
        const pickerOrigin =
          ancestorOrigins && ancestorOrigins.length > 0
            ? ancestorOrigins[ancestorOrigins.length - 1]
            : window.location.origin;

        const picker = new window.google.picker.PickerBuilder()
          .addView(window.google.picker.ViewId.DOCS)
          .setOAuthToken(token)
          .setCallback((data: GooglePickerData) => {
            if (data.action === window.google?.picker?.Action.PICKED && data.docs?.[0]) {
              setPickedFile(data.docs[0]);
            }
          })
          .setOrigin(pickerOrigin)
          .build();
        picker.setVisible(true);
      });
    };

    if (window.gapi) {
      openPicker();
      return;
    }

    const script = document.createElement('script');
    script.src = 'https://apis.google.com/js/api.js';
    script.async = true;
    script.onload = openPicker;
    script.onerror = () => setErrorBanner('Failed to load Google Picker script.');
    document.body.appendChild(script);
  };

  // Document reader
  const loadDocumentContent = async (docId: string) => {
    const token = requireToken();
    if (!token) return;
    setLoading(true);
    try {
      const res = await fetch(
        `https://docs.googleapis.com/v1/documents/${encodeURIComponent(docId)}`,
        { headers: { Authorization: `Bearer ${token}` } }
      );
      await ensureGoogleOk(res, 'Failed to read document.');
      const data = await res.json();
      setSelectedDocId(docId);
      setDocTitle(data.title ?? 'Untitled Document');
      const contentArr = data.body?.content ?? [];
      const extracted = contentArr
        .map((el: any) =>
          (el.paragraph?.elements ?? [])
            .map((p: any) => p.textRun?.content ?? '')
            .join('')
        )
        .join('');
      setDocBodyText(extracted || '(Empty document)');
    } catch (err: unknown) {
      setErrorBanner(err instanceof Error ? err.message : 'Unable to open Google Doc.');
    } finally {
      setLoading(false);
    }
  };

  // Spreadsheet reader (fetches actual sheet tab names first, never hardcodes Sheet1)
  const loadSpreadsheet = async (spreadsheetId: string) => {
    const token = requireToken();
    if (!token) return;
    setLoading(true);
    try {
      const metaRes = await fetch(
        `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
          spreadsheetId
        )}?fields=properties.title,sheets.properties.title`,
        { headers: { Authorization: `Bearer ${token}` } }
      );
      await ensureGoogleOk(metaRes, 'Failed to load spreadsheet.');
      const meta = await metaRes.json();

      const tabTitles: string[] = (meta.sheets ?? [])
        .map((s: any) => s.properties?.title)
        .filter(Boolean);
      setSelectedSheetId(spreadsheetId);
      setSheetTabs(tabTitles);
      const firstTab = tabTitles[0];
      if (!firstTab) {
        setActiveSheetTab('');
        setSheetRows([]);
        return;
      }
      setActiveSheetTab(firstTab);
      await loadSheetTabValues(spreadsheetId, firstTab, token);
    } catch (err: unknown) {
      setErrorBanner(err instanceof Error ? err.message : 'Unable to open Google Sheet.');
    } finally {
      setLoading(false);
    }
  };

  const loadSheetTabValues = async (
    spreadsheetId: string,
    tabName: string,
    providedToken?: string
  ) => {
    const token = providedToken ?? requireToken();
    if (!token) return;
    const range = encodeURIComponent(`'${tabName}'!A1:H25`);
    const valRes = await fetch(
      `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
        spreadsheetId
      )}/values/${range}`,
      { headers: { Authorization: `Bearer ${token}` } }
    );
    await ensureGoogleOk(valRes, 'Failed to read sheet range.');
    const valData = await valRes.json();
    setActiveSheetTab(tabName);
    setSheetRows(valData.values ?? []);
  };

  const loadFormDetails = async (formId: string) => {
    const token = requireToken();
    if (!token) return;
    setLoading(true);
    try {
      const safeId = encodeURIComponent(formId.trim());
      const [formRes, respRes] = await Promise.all([
        fetch(`https://forms.googleapis.com/v1/forms/${safeId}`, {
          headers: { Authorization: `Bearer ${token}` },
        }),
        fetch(`https://forms.googleapis.com/v1/forms/${safeId}/responses`, {
          headers: { Authorization: `Bearer ${token}` },
        }),
      ]);
      await ensureGoogleOk(formRes, 'Failed to load form.');
      const formData = await formRes.json();
      const respData = respRes.ok ? await respRes.json() : { responses: [] };
      setSelectedFormTitle(formData.info?.title ?? 'Untitled Form');
      setFormQuestions(
        (formData.items ?? []).map((item: any) => item.title || '(Untitled item)')
      );
      setFormResponseCount((respData.responses ?? []).length);
    } catch (err: unknown) {
      setErrorBanner(err instanceof Error ? err.message : 'Unable to inspect form.');
    } finally {
      setLoading(false);
    }
  };

  const loadCourseAnnouncements = async (courseId: string) => {
    const token = requireToken();
    if (!token) return;
    setSelectedCourseId(courseId);
    const res = await fetch(
      `https://classroom.googleapis.com/v1/courses/${encodeURIComponent(
        courseId
      )}/announcements?pageSize=10`,
      { headers: { Authorization: `Bearer ${token}` } }
    );
    if (res.status === 401) {
      await ensureGoogleOk(res, 'Google session expired.');
      return;
    }
    if (res.ok) {
      const data = await res.json();
      setAnnouncements(data.announcements ?? []);
    }
  };

  const executePendingConfirmation = async () => {
    if (!pendingAction) return;
    setConfirmBusy(true);
    try {
      await pendingAction.onConfirm();
      setPendingAction(null);
    } catch (err: unknown) {
      setErrorBanner(err instanceof Error ? err.message : 'Action failed.');
      setPendingAction(null);
    } finally {
      setConfirmBusy(false);
    }
  };

  if (needsAuth) {
    return (
      <div className="h-full flex items-center justify-center p-6 bg-zinc-50 dark:bg-zinc-950 text-zinc-900 dark:text-zinc-100">
        <div className="w-full max-w-md border border-zinc-300 dark:border-zinc-800 bg-white dark:bg-zinc-900 rounded-[2px] p-6 space-y-4">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 bg-blue-600 text-white flex items-center justify-center rounded-[2px]">
              <HardDrive size={16} />
            </div>
            <div>
              <h2 className="text-base font-bold tracking-tight">Google Workspace</h2>
              <p className="text-xs text-zinc-500">
                Connect your account to access Drive, Docs, Sheets, Gmail, Calendar, Tasks, Meet, Forms, Chat, and Classroom.
              </p>
            </div>
          </div>

          {authError && (
            <div className="p-2.5 text-xs border border-red-500/40 bg-red-500/10 text-red-500 rounded-[2px]">
              {authError}
            </div>
          )}

          <div className="pt-2">
            <GoogleSignInButton
              onClick={handleLogin}
              disabled={isLoggingIn}
              label={isLoggingIn ? 'Connecting...' : 'Sign in with Google'}
            />
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="h-full flex flex-col @lg:flex-row bg-white dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100 relative overflow-hidden">
      {/* Service Rail (Horizontal strip in narrow windows, left rail in wide windows) */}
      <aside className="w-full @lg:w-44 border-b @lg:border-b-0 @lg:border-r border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-950 flex flex-row @lg:flex-col justify-between shrink-0 overflow-x-auto @lg:overflow-x-visible @lg:overflow-y-auto @lg:min-h-0">
        <div className="p-2 flex flex-row @lg:flex-col gap-1 @lg:space-y-0.5 @lg:overflow-y-auto min-w-max @lg:min-w-0 min-h-0">
          <div className="hidden @lg:block px-2 py-1 text-[11px] font-semibold text-zinc-500">
            Workspace Apps
          </div>
          {SERVICES.map((svc) => {
            const active = activeService === svc.id;
            return (
              <button
                key={svc.id}
                type="button"
                onClick={() => void handleSwitchService(svc.id)}
                className={`gpu-120 px-2.5 py-1.5 flex items-center gap-2 text-xs font-medium rounded-[2px] border transition-colors whitespace-nowrap @lg:w-full cursor-pointer ${
                  active
                    ? 'border-amber-500/80 bg-white dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100'
                    : 'border-transparent text-zinc-600 dark:text-zinc-400 hover:bg-zinc-200/60 dark:hover:bg-zinc-900'
                }`}
              >
                {svc.icon}
                <span className="truncate">{svc.label}</span>
              </button>
            );
          })}
        </div>

        {/* Account Footer */}
        <div className="hidden @lg:block p-2.5 border-t border-zinc-200 dark:border-zinc-800 space-y-2">
          <div className="text-[11px] truncate font-medium">
            {user?.displayName || user?.email || 'Connected Account'}
          </div>
          <button
            type="button"
            onClick={handleSignOut}
            className="gpu-120 w-full h-8 text-[11px] font-medium border border-zinc-300 dark:border-zinc-800 hover:border-red-500 hover:text-red-500 rounded-[2px] flex items-center justify-center gap-1.5 whitespace-nowrap cursor-pointer"
          >
            <LogOut size={11} />
            Sign Out
          </button>
        </div>
      </aside>

      {/* Main Workspace Stage */}
      <div className="flex-1 flex flex-col min-w-0 min-h-0">
        {/* Service Toolbar */}
        <div className="h-11 px-3 border-b border-zinc-200 dark:border-zinc-800 flex items-center justify-between gap-2 shrink-0">
          <div className="text-xs font-bold tracking-tight flex items-center gap-2 min-w-0">
            <span className="truncate">{SERVICES.find((s) => s.id === activeService)?.label}</span>
            {statusMessage && (
              <span className="text-[11px] font-normal text-emerald-500 truncate">
                · {statusMessage}
              </span>
            )}
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={handleSignOut}
              title="Sign Out"
              className="@lg:hidden w-8 h-8 text-xs font-medium border border-zinc-300 dark:border-zinc-700 hover:border-red-500 hover:text-red-500 rounded-[2px] flex items-center justify-center cursor-pointer"
            >
              <LogOut size={13} />
            </button>
            <button
              type="button"
              onClick={() => void fetchServiceData(activeService)}
              className="gpu-120 h-8 px-2.5 text-xs font-medium border border-zinc-300 dark:border-zinc-700 hover:border-amber-500 rounded-[2px] flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
            >
              <RefreshCw size={12} className={loading ? 'animate-spin' : ''} />
              Refresh
            </button>
          </div>
        </div>

        {errorBanner && (
          <div className="mx-3 mt-3 p-2.5 text-xs border border-red-500/40 bg-red-500/10 text-red-500 rounded-[2px] flex items-center justify-between gap-2">
            <span>{errorBanner}</span>
            <button
              type="button"
              onClick={() => setErrorBanner(null)}
              className="underline shrink-0 cursor-pointer"
            >
              Dismiss
            </button>
          </div>
        )}

        <div className="flex-1 overflow-y-auto p-3 @sm:p-4 min-h-0">
          <div className="max-w-5xl mx-auto space-y-3">
          {/* DRIVE & PICKER */}
          {activeService === 'drive' && (
            <div className="space-y-3">
              <div className="flex flex-nowrap items-center gap-2 overflow-x-auto">
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    void fetchServiceData('drive');
                  }}
                  className="flex-1 flex items-center gap-1.5 min-w-[200px]"
                >
                  <div className="flex-1 h-8 px-2.5 flex items-center border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-950 rounded-[2px]">
                    <Search size={12} className="text-zinc-400 mr-2 shrink-0" />
                    <input
                      type="text"
                      value={driveQuery}
                      onChange={(e) => setDriveQuery(e.target.value)}
                      placeholder="Search Google Drive..."
                      className="flex-1 text-xs bg-transparent focus:outline-none min-w-0"
                    />
                  </div>
                  <button
                    type="submit"
                    className="h-8 px-3 text-xs font-medium bg-zinc-900 dark:bg-zinc-800 text-white rounded-[2px] whitespace-nowrap shrink-0"
                  >
                    Search
                  </button>
                </form>

                <button
                  type="button"
                  onClick={() => setDriveVideosOnly((v) => !v)}
                  className={`h-8 px-3 text-xs font-semibold rounded-[2px] border flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                    driveVideosOnly
                      ? 'bg-amber-500 border-amber-500 text-zinc-950'
                      : 'border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-950 hover:border-amber-500'
                  }`}
                >
                  <Film size={13} />
                  <span>MP4 Videos</span>
                </button>

                <button
                  type="button"
                  onClick={launchGooglePicker}
                  className="h-8 px-3 text-xs font-semibold bg-amber-500 text-zinc-950 hover:bg-amber-400 rounded-[2px] flex items-center gap-1.5 whitespace-nowrap shrink-0"
                >
                  <FolderOpen size={13} />
                  Open Google Picker
                </button>
              </div>

              {pickedFile && (
                <div className="p-2.5 border border-amber-500 bg-amber-500/10 rounded-[2px] flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span>
                    Picked via Google Picker: <strong>{pickedFile.name}</strong>
                  </span>
                  <div className="flex items-center gap-1.5">
                    {onSetLiveWallpaper && isVideoDriveFile(pickedFile.mimeType, pickedFile.name) && (
                      <button
                        type="button"
                        disabled={settingWallpaperId === pickedFile.id}
                        onClick={() => void handleApplyLiveWallpaper(pickedFile)}
                        className="px-2.5 py-1 bg-amber-500 hover:bg-amber-400 text-zinc-950 font-semibold rounded-[2px] flex items-center gap-1 cursor-pointer disabled:opacity-60"
                      >
                        <Palette size={12} />
                        <span>
                          {settingWallpaperId === pickedFile.id
                            ? 'Applying...'
                            : 'Set Live Wallpaper'}
                        </span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() =>
                        void pinToCloudSql('drive', pickedFile.id, pickedFile.name, pickedFile.url)
                      }
                      className="px-2.5 py-1 border border-amber-500/60 bg-white/60 dark:bg-zinc-900 font-semibold rounded-[2px]"
                    >
                      Pin File
                    </button>
                  </div>
                </div>
              )}

              {activeWallpaper?.startsWith('drive:') && onOpenThemes && (
                <div className="px-3 py-2 border border-emerald-500/40 bg-emerald-500/10 rounded-[2px] flex items-center justify-between gap-2 text-xs">
                  <span className="text-emerald-700 dark:text-emerald-300 font-medium truncate">
                    Live Drive MP4 wallpaper is active on your desktop.
                  </span>
                  <button
                    type="button"
                    onClick={onOpenThemes}
                    className="px-2.5 py-1 bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-950 font-semibold rounded-[2px] shrink-0 cursor-pointer"
                  >
                    Open Themes
                  </button>
                </div>
              )}

              <div className="border border-zinc-200 dark:border-zinc-800 rounded-[2px] divide-y divide-zinc-200 dark:divide-zinc-800">
                {driveFiles.length === 0 ? (
                  <div className="p-6 text-center text-xs text-zinc-500">
                    {loading
                      ? 'Loading Drive files...'
                      : driveVideosOnly
                        ? 'No MP4 or video files found in Google Drive.'
                        : 'No files found in Google Drive.'}
                  </div>
                ) : (
                  driveFiles.map((f) => {
                    const isVideo = isVideoDriveFile(f.mimeType, f.name);
                    const isActiveWallpaper = activeWallpaper === `drive:${f.id}`;
                    return (
                    <div
                      key={f.id}
                      className="px-3 py-2 flex items-center justify-between gap-3 text-xs hover:bg-zinc-50 dark:hover:bg-zinc-800/50"
                    >
                      <div className="min-w-0">
                        <div className="font-medium truncate flex items-center gap-1.5">
                          <span className="truncate">{f.name}</span>
                          {isActiveWallpaper && (
                            <span className="text-[11px] font-medium text-emerald-600 dark:text-emerald-400 shrink-0">
                              · Live Wallpaper
                            </span>
                          )}
                        </div>
                        <div className="text-[11px] font-mono text-zinc-500 truncate">
                          {f.mimeType.replace('application/vnd.google-apps.', '')}
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        {onSetLiveWallpaper && isVideo && (
                            <button
                              type="button"
                              disabled={settingWallpaperId === f.id}
                              onClick={() => void handleApplyLiveWallpaper(f)}
                              title="Use video as Live Desktop Wallpaper"
                              className={`gpu-120 h-8 px-2.5 text-[11px] font-semibold rounded-[2px] flex items-center gap-1 cursor-pointer disabled:opacity-60 whitespace-nowrap ${
                                isActiveWallpaper
                                  ? 'bg-emerald-600 text-white hover:bg-emerald-500'
                                  : 'bg-amber-500 hover:bg-amber-400 text-zinc-950'
                              }`}
                            >
                              {isActiveWallpaper ? <Check size={11} /> : <Palette size={11} />}
                              <span>
                                {settingWallpaperId === f.id
                                  ? 'Applying...'
                                  : isActiveWallpaper
                                    ? 'Active Wallpaper'
                                    : 'Set Live Wallpaper'}
                              </span>
                            </button>
                          )}
                        <button
                          type="button"
                          onClick={() => void pinToCloudSql('drive', f.id, f.name, f.webViewLink)}
                          title="Pin to Workspace"
                          className="w-8 h-8 flex items-center justify-center border border-zinc-300 dark:border-zinc-700 hover:border-amber-500 rounded-[2px] cursor-pointer"
                        >
                          <Pin size={12} />
                        </button>
                        {f.webViewLink && (
                          <a
                            href={f.webViewLink}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="w-8 h-8 border border-zinc-300 dark:border-zinc-700 hover:border-amber-500 rounded-[2px] flex items-center justify-center"
                          >
                            <ExternalLink size={12} />
                          </a>
                        )}
                        <button
                          type="button"
                          onClick={() =>
                            setPendingAction({
                              title: 'Delete Drive File?',
                              description: `Permanently delete "${f.name}" from your Google Drive? This action cannot be undone.`,
                              confirmLabel: 'Delete File',
                              destructive: true,
                              onConfirm: async () => {
                                const token = requireToken();
                                if (!token) return;
                                const res = await fetch(
                                  `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(
                                    f.id
                                  )}`,
                                  {
                                    method: 'DELETE',
                                    headers: { Authorization: `Bearer ${token}` },
                                  }
                                );
                                if (!res.ok) throw new Error('Failed to delete file from Drive.');
                                setDriveFiles((prev) => prev.filter((item) => item.id !== f.id));
                              },
                            })
                          }
                          title="Delete from Drive"
                          className="w-8 h-8 flex items-center justify-center border border-red-500/40 text-red-500 hover:bg-red-500/10 rounded-[2px] cursor-pointer"
                        >
                          <Trash2 size={12} />
                        </button>
                      </div>
                    </div>
                    );
                  })
                )}
              </div>
            </div>
          )}

          {/* DOCS */}
          {activeService === 'docs' && (
            <div className="space-y-3">
              <div className="flex gap-2">
                <input
                  type="text"
                  value={newDocTitle}
                  onChange={(e) => setNewDocTitle(e.target.value)}
                  placeholder="New Google Doc title..."
                  className="flex-1 h-8 px-2.5 text-xs border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-950 rounded-[2px]"
                />
                <button
                  type="button"
                  onClick={() => {
                    if (!newDocTitle.trim()) return;
                    setPendingAction({
                      title: 'Create Google Doc?',
                      description: `Create a new Google Document titled "${newDocTitle.trim()}" in your Drive?`,
                      confirmLabel: 'Create Document',
                      onConfirm: async () => {
                        const token = requireToken();
                        if (!token) return;
                        const res = await fetch('https://docs.googleapis.com/v1/documents', {
                          method: 'POST',
                          headers: {
                            Authorization: `Bearer ${token}`,
                            'Content-Type': 'application/json',
                          },
                          body: JSON.stringify({ title: newDocTitle.trim() }),
                        });
                        const data = await res.json();
                        if (!res.ok) throw new Error(data.error?.message || 'Failed to create Doc.');
                        setNewDocTitle('');
                        await fetchServiceData('docs');
                        await loadDocumentContent(data.documentId);
                      },
                    });
                  }}
                  className="gpu-120 h-8 px-3 text-xs font-semibold bg-amber-500 hover:bg-amber-400 text-zinc-950 rounded-[2px] flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Plus size={13} />
                  Create Doc
                </button>
              </div>

              <div className="grid grid-cols-1 @md:grid-cols-2 gap-3">
                <div className="border border-zinc-200 dark:border-zinc-800 rounded-[2px] divide-y divide-zinc-200 dark:divide-zinc-800 max-h-80 overflow-y-auto">
                  {docsList.map((doc) => (
                    <button
                      key={doc.id}
                      type="button"
                      onClick={() => void loadDocumentContent(doc.id)}
                      className={`w-full px-3 py-2 text-left text-xs flex items-center justify-between hover:bg-zinc-50 dark:hover:bg-zinc-800/50 ${
                        selectedDocId === doc.id ? 'bg-amber-500/10 font-semibold' : ''
                      }`}
                    >
                      <span className="truncate">{doc.name}</span>
                      <span className="text-[10px] font-mono text-zinc-500 ml-2">Open</span>
                    </button>
                  ))}
                  {docsList.length === 0 && (
                    <div className="p-4 text-xs text-zinc-500">No Google Docs found.</div>
                  )}
                </div>

                <div className="border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-950 rounded-[2px] p-3 space-y-2.5">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold truncate">
                      {selectedDocId ? docTitle : 'Select a Document'}
                    </span>
                    {selectedDocId && (
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => void pinToCloudSql('docs', selectedDocId, docTitle)}
                          className="text-[11px] px-2 py-0.5 border border-zinc-300 dark:border-zinc-700 rounded-[2px]"
                        >
                          Pin
                        </button>
                      </div>
                    )}
                  </div>
                  <pre className="text-xs font-mono whitespace-pre-wrap max-h-44 overflow-y-auto text-zinc-700 dark:text-zinc-300">
                    {selectedDocId ? docBodyText : 'Choose any Google Doc on the left to inspect or append text.'}
                  </pre>
                  {selectedDocId && (
                    <div className="flex gap-1.5 pt-2 border-t border-zinc-200 dark:border-zinc-800">
                      <input
                        type="text"
                        value={docAppendText}
                        onChange={(e) => setDocAppendText(e.target.value)}
                        placeholder="Append paragraph..."
                        className="flex-1 h-7 px-2 text-xs border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 rounded-[2px]"
                      />
                      <button
                        type="button"
                        onClick={() => {
                          if (!docAppendText.trim() || !selectedDocId) return;
                          setPendingAction({
                            title: 'Update Google Doc?',
                            description: `Append text to "${docTitle}"?`,
                            confirmLabel: 'Append Text',
                            onConfirm: async () => {
                              const token = requireToken();
                              if (!token) return;
                              const res = await fetch(
                                `https://docs.googleapis.com/v1/documents/${encodeURIComponent(
                                  selectedDocId
                                )}:batchUpdate`,
                                {
                                  method: 'POST',
                                  headers: {
                                    Authorization: `Bearer ${token}`,
                                    'Content-Type': 'application/json',
                                  },
                                  body: JSON.stringify({
                                    requests: [
                                      {
                                        insertText: {
                                          endOfSegmentLocation: { segmentId: '' },
                                          text: `\n${docAppendText.trim()}`,
                                        },
                                      },
                                    ],
                                  }),
                                }
                              );
                              if (!res.ok) throw new Error('Failed to update document.');
                              setDocAppendText('');
                              await loadDocumentContent(selectedDocId);
                            },
                          });
                        }}
                        className="h-7 px-2.5 text-xs font-medium bg-amber-500 text-zinc-950 rounded-[2px]"
                      >
                        Append
                      </button>
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* SHEETS */}
          {activeService === 'sheets' && (
            <div className="grid grid-cols-1 @md:grid-cols-3 gap-3">
              <div className="border border-zinc-200 dark:border-zinc-800 rounded-[2px] divide-y divide-zinc-200 dark:divide-zinc-800 max-h-96 overflow-y-auto">
                {sheetsList.map((s) => (
                  <button
                    key={s.id}
                    type="button"
                    onClick={() => void loadSpreadsheet(s.id)}
                    className={`w-full px-3 py-2 text-left text-xs hover:bg-zinc-50 dark:hover:bg-zinc-800/50 ${
                      selectedSheetId === s.id ? 'bg-amber-500/10 font-semibold' : ''
                    }`}
                  >
                    <div className="truncate">{s.name}</div>
                  </button>
                ))}
                {sheetsList.length === 0 && (
                  <div className="p-4 text-xs text-zinc-500">No spreadsheets found.</div>
                )}
              </div>

              <div className="@md:col-span-2 border border-zinc-200 dark:border-zinc-800 rounded-[2px] p-3 space-y-2.5 min-w-0">
                {selectedSheetId ? (
                  <>
                    <div className="flex flex-nowrap items-center justify-between gap-2">
                      <div className="flex items-center gap-1 overflow-x-auto min-w-0">
                        {sheetTabs.map((tab) => (
                          <button
                            key={tab}
                            type="button"
                            onClick={() => void loadSheetTabValues(selectedSheetId, tab)}
                            className={`px-2 py-1 text-xs rounded-[2px] border ${
                              activeSheetTab === tab
                                ? 'border-amber-500 bg-amber-500 text-zinc-950 font-semibold'
                                : 'border-zinc-300 dark:border-zinc-700'
                            }`}
                          >
                            {tab}
                          </button>
                        ))}
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() =>
                            void pinToCloudSql('sheets', selectedSheetId, activeSheetTab || 'Spreadsheet')
                          }
                          className="text-xs px-2 py-1 border border-zinc-300 dark:border-zinc-700 rounded-[2px]"
                        >
                          Pin Sheet
                        </button>
                      </div>
                    </div>

                    <div className="overflow-auto max-h-56 border border-zinc-200 dark:border-zinc-800">
                      <table className="w-full text-xs font-mono tabular-nums border-collapse">
                        <tbody>
                          {sheetRows.map((row, rIdx) => (
                            <tr
                              key={rIdx}
                              className="border-b border-zinc-200 dark:border-zinc-800"
                            >
                              {row.map((cell, cIdx) => (
                                <td
                                  key={cIdx}
                                  className="px-2 py-1 border-r border-zinc-200 dark:border-zinc-800 truncate max-w-[140px]"
                                >
                                  {cell}
                                </td>
                              ))}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>

                    <div className="flex gap-1.5">
                      <input
                        type="text"
                        value={appendRowInput}
                        onChange={(e) => setAppendRowInput(e.target.value)}
                        placeholder="Append comma-separated row (e.g. Task A, 100, Done)"
                        className="flex-1 h-7 px-2 text-xs border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-950 rounded-[2px]"
                      />
                      <button
                        type="button"
                        onClick={() => {
                          if (!appendRowInput.trim() || !selectedSheetId || !activeSheetTab) return;
                          const values = appendRowInput.split(',').map((v) => v.trim());
                          setPendingAction({
                            title: 'Append Spreadsheet Row?',
                            description: `Append [${values.join(', ')}] to tab "${activeSheetTab}"?`,
                            confirmLabel: 'Append Row',
                            onConfirm: async () => {
                              const token = requireToken();
                              if (!token) return;
                              const range = encodeURIComponent(`'${activeSheetTab}'!A1`);
                              const res = await fetch(
                                `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
                                  selectedSheetId
                                )}/values/${range}:append?valueInputOption=USER_ENTERED`,
                                {
                                  method: 'POST',
                                  headers: {
                                    Authorization: `Bearer ${token}`,
                                    'Content-Type': 'application/json',
                                  },
                                  body: JSON.stringify({ values: [values] }),
                                }
                              );
                              if (!res.ok) throw new Error('Failed to append spreadsheet row.');
                              setAppendRowInput('');
                              await loadSheetTabValues(selectedSheetId, activeSheetTab);
                            },
                          });
                        }}
                        className="h-7 px-2.5 text-xs font-semibold bg-amber-500 text-zinc-950 rounded-[2px]"
                      >
                        Append Row
                      </button>
                    </div>
                  </>
                ) : (
                  <div className="p-6 text-xs text-zinc-500">
                    Select a spreadsheet on the left to inspect its tabs and cell values.
                  </div>
                )}
              </div>
            </div>
          )}

          {/* GMAIL */}
          {activeService === 'gmail' && (
            <div className="grid grid-cols-1 @md:grid-cols-3 gap-3">
              <div className="@md:col-span-2 border border-zinc-200 dark:border-zinc-800 rounded-[2px] divide-y divide-zinc-200 dark:divide-zinc-800 min-w-0">
                {emails.map((mail) => (
                  <div key={mail.id} className="p-3 flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="text-xs font-semibold truncate">{mail.subject}</div>
                      <div className="text-[11px] font-mono text-zinc-500 truncate">
                        {mail.from}
                      </div>
                      <p className="text-xs text-zinc-600 dark:text-zinc-400 mt-1 line-clamp-2">
                        {mail.snippet}
                      </p>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() =>
                          setPendingAction({
                            title: 'Move Email to Trash?',
                            description: `Move "${mail.subject}" to Gmail Trash?`,
                            confirmLabel: 'Move to Trash',
                            destructive: true,
                            onConfirm: async () => {
                              const token = requireToken();
                              if (!token) return;
                              const res = await fetch(
                                `https://gmail.googleapis.com/gmail/v1/users/me/messages/${encodeURIComponent(
                                  mail.id
                                )}/trash`,
                                {
                                  method: 'POST',
                                  headers: { Authorization: `Bearer ${token}` },
                                }
                              );
                              if (!res.ok) throw new Error('Failed to trash email.');
                              setEmails((prev) => prev.filter((item) => item.id !== mail.id));
                            },
                          })
                        }
                        title="Trash Email"
                        aria-label="Trash Email"
                        className="w-8 h-8 flex items-center justify-center border border-red-500/40 text-red-500 hover:bg-red-500/10 rounded-[2px] shrink-0 cursor-pointer"
                      >
                        <Trash2 size={12} />
                      </button>
                    </div>
                  </div>
                ))}
                {emails.length === 0 && (
                  <div className="p-6 text-xs text-zinc-500">No recent Gmail messages loaded.</div>
                )}
              </div>

              <div className="border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-950 rounded-[2px] p-3 space-y-2.5">
                <div className="text-xs font-bold">Compose Email</div>
                <input
                  type="email"
                  value={composeTo}
                  onChange={(e) => setComposeTo(e.target.value)}
                  placeholder="To (recipient@example.com)"
                  className="w-full h-8 px-2.5 text-xs border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 rounded-[2px]"
                />
                <input
                  type="text"
                  value={composeSubject}
                  onChange={(e) => setComposeSubject(e.target.value)}
                  placeholder="Subject"
                  className="w-full h-8 px-2.5 text-xs border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 rounded-[2px]"
                />
                <textarea
                  rows={5}
                  value={composeBody}
                  onChange={(e) => setComposeBody(e.target.value)}
                  placeholder="Write message..."
                  className="w-full p-2.5 text-xs border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 rounded-[2px] resize-none"
                />
                <button
                  type="button"
                  onClick={() => {
                    if (!composeTo.trim() || !composeSubject.trim()) return;
                    setPendingAction({
                      title: 'Send Email via Gmail?',
                      description: `Send email titled "${composeSubject.trim()}" to ${composeTo.trim()}?`,
                      confirmLabel: 'Send Email',
                      onConfirm: async () => {
                        const token = requireToken();
                        if (!token) return;
                        const rawEmail = [
                          `To: ${composeTo.trim()}`,
                          `Subject: ${composeSubject.trim()}`,
                          'Content-Type: text/plain; charset="UTF-8"',
                          '',
                          composeBody,
                        ].join('\r\n');
                        const encoded = encodeBase64Url(rawEmail);
                        const res = await fetch(
                          'https://gmail.googleapis.com/gmail/v1/users/me/messages/send',
                          {
                            method: 'POST',
                            headers: {
                              Authorization: `Bearer ${token}`,
                              'Content-Type': 'application/json',
                            },
                            body: JSON.stringify({ raw: encoded }),
                          }
                        );
                        if (!res.ok) throw new Error('Failed to send email.');
                        setComposeTo('');
                        setComposeSubject('');
                        setComposeBody('');
                        setStatusMessage('Email sent.');
                      },
                    });
                  }}
                  className="w-full h-8 bg-amber-500 text-zinc-950 text-xs font-semibold rounded-[2px] flex items-center justify-center gap-1.5"
                >
                  <Send size={12} />
                  Send Message
                </button>
              </div>
            </div>
          )}

          {/* CALENDAR */}
          {activeService === 'calendar' && (
            <div className="space-y-3">
              <div className="flex flex-nowrap gap-2 overflow-x-auto">
                <input
                  type="text"
                  value={eventTitle}
                  onChange={(e) => setEventTitle(e.target.value)}
                  placeholder="New calendar event title..."
                  className="flex-1 min-w-[180px] h-8 px-2.5 text-xs border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-950 rounded-[2px]"
                />
                <input
                  type="datetime-local"
                  value={eventStart}
                  onChange={(e) => setEventStart(e.target.value)}
                  className="h-8 px-2 text-xs font-mono border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-950 rounded-[2px]"
                />
                <button
                  type="button"
                  onClick={() => {
                    if (!eventTitle.trim()) return;
                    const startDate = new Date(eventStart);
                    const endDate = new Date(startDate.getTime() + 3600000);
                    setPendingAction({
                      title: 'Create Calendar Event?',
                      description: `Add "${eventTitle.trim()}" on ${startDate.toLocaleString()} to your primary Google Calendar?`,
                      confirmLabel: 'Create Event',
                      onConfirm: async () => {
                        const token = requireToken();
                        if (!token) return;
                        const res = await fetch(
                          'https://www.googleapis.com/calendar/v3/calendars/primary/events',
                          {
                            method: 'POST',
                            headers: {
                              Authorization: `Bearer ${token}`,
                              'Content-Type': 'application/json',
                            },
                            body: JSON.stringify({
                              summary: eventTitle.trim(),
                              start: { dateTime: startDate.toISOString() },
                              end: { dateTime: endDate.toISOString() },
                            }),
                          }
                        );
                        if (!res.ok) throw new Error('Failed to create event.');
                        setEventTitle('');
                        await fetchServiceData('calendar');
                      },
                    });
                  }}
                  className="h-8 px-3 text-xs font-semibold bg-amber-500 text-zinc-950 rounded-[2px] flex items-center gap-1"
                >
                  <Plus size={13} />
                  Add Event
                </button>
              </div>

              <div className="border border-zinc-200 dark:border-zinc-800 rounded-[2px] divide-y divide-zinc-200 dark:divide-zinc-800">
                {events.map((ev) => (
                  <div key={ev.id} className="px-3 py-2 flex items-center justify-between gap-3 text-xs">
                    <div className="min-w-0">
                      <div className="font-semibold truncate">{ev.summary || '(Untitled Event)'}</div>
                      <div className="text-[11px] font-mono tabular-nums text-zinc-500">
                        {ev.start?.dateTime
                          ? new Date(ev.start.dateTime).toLocaleString()
                          : ev.start?.date ?? ''}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        setPendingAction({
                          title: 'Delete Calendar Event?',
                          description: `Remove "${ev.summary || 'this event'}" from Google Calendar?`,
                          confirmLabel: 'Delete Event',
                          destructive: true,
                          onConfirm: async () => {
                            const token = requireToken();
                            if (!token) return;
                            const res = await fetch(
                              `https://www.googleapis.com/calendar/v3/calendars/primary/events/${encodeURIComponent(
                                ev.id
                              )}`,
                              {
                                method: 'DELETE',
                                headers: { Authorization: `Bearer ${token}` },
                              }
                            );
                            if (!res.ok) throw new Error('Failed to delete event.');
                            setEvents((prev) => prev.filter((item) => item.id !== ev.id));
                          },
                        })
                      }
                      className="w-8 h-8 flex items-center justify-center border border-red-500/40 text-red-500 hover:bg-red-500/10 rounded-[2px] shrink-0 cursor-pointer"
                    >
                      <Trash2 size={12} />
                    </button>
                  </div>
                ))}
                {events.length === 0 && (
                  <div className="p-6 text-xs text-zinc-500">No upcoming events found.</div>
                )}
              </div>
            </div>
          )}

          {/* TASKS */}
          {activeService === 'tasks' && (
            <div className="space-y-3">
              <div className="flex flex-nowrap items-center gap-2 overflow-x-auto">
                {taskLists.map((tl) => (
                  <button
                    key={tl.id}
                    type="button"
                    onClick={async () => {
                      const token = requireToken();
                      if (!token) return;
                      setSelectedTaskListId(tl.id);
                      const res = await fetch(
                        `https://tasks.googleapis.com/tasks/v1/lists/${encodeURIComponent(tl.id)}/tasks`,
                        { headers: { Authorization: `Bearer ${token}` } }
                      );
                      if (res.ok) {
                        const d = await res.json();
                        setTasks(d.items ?? []);
                      }
                    }}
                    className={`px-2.5 py-1 text-xs rounded-[2px] border ${
                      selectedTaskListId === tl.id
                        ? 'border-amber-500 bg-amber-500 text-zinc-950 font-semibold'
                        : 'border-zinc-300 dark:border-zinc-700'
                    }`}
                  >
                    {tl.title}
                  </button>
                ))}
              </div>

              <div className="flex gap-2">
                <input
                  type="text"
                  value={newTaskTitle}
                  onChange={(e) => setNewTaskTitle(e.target.value)}
                  placeholder="New Google Task..."
                  className="flex-1 h-8 px-2.5 text-xs border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-950 rounded-[2px]"
                />
                <button
                  type="button"
                  onClick={() => {
                    if (!newTaskTitle.trim()) return;
                    setPendingAction({
                      title: 'Create Google Task?',
                      description: `Add "${newTaskTitle.trim()}" to your Google Tasks list?`,
                      confirmLabel: 'Add Task',
                      onConfirm: async () => {
                        const token = requireToken();
                        if (!token) return;
                        const res = await fetch(
                          `https://tasks.googleapis.com/tasks/v1/lists/${encodeURIComponent(
                            selectedTaskListId
                          )}/tasks`,
                          {
                            method: 'POST',
                            headers: {
                              Authorization: `Bearer ${token}`,
                              'Content-Type': 'application/json',
                            },
                            body: JSON.stringify({ title: newTaskTitle.trim() }),
                          }
                        );
                        if (!res.ok) throw new Error('Failed to create task.');
                        setNewTaskTitle('');
                        await fetchServiceData('tasks');
                      },
                    });
                  }}
                  className="h-8 px-3 text-xs font-semibold bg-amber-500 text-zinc-950 rounded-[2px]"
                >
                  Add Task
                </button>
              </div>

              <div className="border border-zinc-200 dark:border-zinc-800 rounded-[2px] divide-y divide-zinc-200 dark:divide-zinc-800">
                {tasks.map((t) => (
                  <div key={t.id} className="px-3 py-2 flex items-center justify-between gap-3 text-xs">
                    <button
                      type="button"
                      onClick={() =>
                        setPendingAction({
                          title: 'Update Task Status?',
                          description: `Mark "${t.title}" as ${
                            t.status === 'completed' ? 'incomplete' : 'completed'
                          }?`,
                          confirmLabel: 'Update Task',
                          onConfirm: async () => {
                            const token = requireToken();
                            if (!token) return;
                            const nextStatus =
                              t.status === 'completed' ? 'needsAction' : 'completed';
                            const res = await fetch(
                              `https://tasks.googleapis.com/tasks/v1/lists/${encodeURIComponent(
                                selectedTaskListId
                              )}/tasks/${encodeURIComponent(t.id)}`,
                              {
                                method: 'PATCH',
                                headers: {
                                  Authorization: `Bearer ${token}`,
                                  'Content-Type': 'application/json',
                                },
                                body: JSON.stringify({ status: nextStatus }),
                              }
                            );
                            if (!res.ok) throw new Error('Failed to update task.');
                            setTasks((prev) =>
                              prev.map((item) =>
                                item.id === t.id ? { ...item, status: nextStatus } : item
                              )
                            );
                          },
                        })
                      }
                      className={`text-left flex-1 truncate ${
                        t.status === 'completed' ? 'line-through text-zinc-500' : 'font-medium'
                      }`}
                    >
                      {t.title}
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setPendingAction({
                          title: 'Delete Google Task?',
                          description: `Delete task "${t.title}"?`,
                          confirmLabel: 'Delete Task',
                          destructive: true,
                          onConfirm: async () => {
                            const token = requireToken();
                            if (!token) return;
                            const res = await fetch(
                              `https://tasks.googleapis.com/tasks/v1/lists/${encodeURIComponent(
                                selectedTaskListId
                              )}/tasks/${encodeURIComponent(t.id)}`,
                              {
                                method: 'DELETE',
                                headers: { Authorization: `Bearer ${token}` },
                              }
                            );
                            if (!res.ok) throw new Error('Failed to delete task.');
                            setTasks((prev) => prev.filter((item) => item.id !== t.id));
                          },
                        })
                      }
                      aria-label="Delete task"
                      className="w-8 h-8 flex items-center justify-center border border-red-500/40 text-red-500 hover:bg-red-500/10 rounded-[2px] shrink-0 cursor-pointer"
                    >
                      <Trash2 size={12} />
                    </button>
                  </div>
                ))}
                {tasks.length === 0 && (
                  <div className="p-6 text-xs text-zinc-500">No tasks in this list.</div>
                )}
              </div>
            </div>
          )}

          {/* CHAT */}
          {activeService === 'chat' && (
            <div className="space-y-3">
              {chatSetupNotice ? (
                <div className="p-4 border border-amber-500/60 bg-amber-500/10 rounded-[2px] space-y-2 text-xs">
                  <div className="font-bold">Google Chat Configuration Required</div>
                  <p className="text-zinc-700 dark:text-zinc-300 leading-relaxed">
                    {chatSetupNotice}
                  </p>
                  <a
                    href="https://console.cloud.google.com/apis/api/chat.googleapis.com/hangouts-chat?project=gen-lang-client-0815869089"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 text-amber-600 dark:text-amber-400 font-semibold hover:underline"
                  >
                    Open Google Chat API Configuration
                    <ExternalLink size={12} />
                  </a>
                </div>
              ) : (
                <div className="grid grid-cols-1 @md:grid-cols-3 gap-3">
                  <div className="border border-zinc-200 dark:border-zinc-800 rounded-[2px] divide-y divide-zinc-200 dark:divide-zinc-800">
                    {chatSpaces.map((sp) => (
                      <button
                        key={sp.name}
                        type="button"
                        onClick={async () => {
                          const token = requireToken();
                          if (!token) return;
                          setSelectedSpace(sp.name);
                          const res = await fetch(
                            `https://chat.googleapis.com/v1/${sp.name}/messages?pageSize=20`,
                            { headers: { Authorization: `Bearer ${token}` } }
                          );
                          if (res.ok) {
                            const d = await res.json();
                            setChatMessages(d.messages ?? []);
                          }
                        }}
                        className={`w-full px-3 py-2 text-left text-xs ${
                          selectedSpace === sp.name ? 'bg-amber-500/10 font-semibold' : ''
                        }`}
                      >
                        {sp.displayName || sp.name}
                      </button>
                    ))}
                  </div>
                  <div className="@md:col-span-2 border border-zinc-200 dark:border-zinc-800 rounded-[2px] p-3 space-y-2 min-w-0">
                    <div className="space-y-1.5 max-h-56 overflow-y-auto">
                      {chatMessages.map((m) => (
                        <div key={m.name} className="text-xs p-2 bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 rounded-[2px]">
                          <div className="font-semibold">{m.sender?.displayName || 'Member'}</div>
                          <div className="mt-0.5">{m.text}</div>
                        </div>
                      ))}
                    </div>
                    {selectedSpace && (
                      <div className="flex gap-1.5">
                        <input
                          type="text"
                          value={chatInput}
                          onChange={(e) => setChatInput(e.target.value)}
                          placeholder="Send message to Chat space..."
                          className="flex-1 h-8 px-2 text-xs border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-950 rounded-[2px]"
                        />
                        <button
                          type="button"
                          onClick={() => {
                            if (!chatInput.trim()) return;
                            setPendingAction({
                              title: 'Send Google Chat Message?',
                              description: `Post "${chatInput.trim()}" to the selected Chat space?`,
                              confirmLabel: 'Send Message',
                              onConfirm: async () => {
                                const token = requireToken();
                                if (!token) return;
                                const res = await fetch(
                                  `https://chat.googleapis.com/v1/${selectedSpace}/messages`,
                                  {
                                    method: 'POST',
                                    headers: {
                                      Authorization: `Bearer ${token}`,
                                      'Content-Type': 'application/json',
                                    },
                                    body: JSON.stringify({ text: chatInput.trim() }),
                                  }
                                );
                                if (!res.ok) throw new Error('Failed to send Chat message.');
                                setChatInput('');
                                await fetchServiceData('chat');
                              },
                            });
                          }}
                          className="h-8 px-3 bg-amber-500 text-zinc-950 text-xs font-semibold rounded-[2px]"
                        >
                          Send
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* FORMS */}
          {activeService === 'forms' && (
            <div className="space-y-3">
              <div className="flex gap-2">
                <input
                  type="text"
                  value={newFormTitle}
                  onChange={(e) => setNewFormTitle(e.target.value)}
                  placeholder="New Google Form title..."
                  className="flex-1 h-8 px-2.5 text-xs border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-950 rounded-[2px]"
                />
                <button
                  type="button"
                  onClick={() => {
                    if (!newFormTitle.trim()) return;
                    setPendingAction({
                      title: 'Create Google Form?',
                      description: `Create a new Google Form titled "${newFormTitle.trim()}"?`,
                      confirmLabel: 'Create Form',
                      onConfirm: async () => {
                        const token = requireToken();
                        if (!token) return;
                        const res = await fetch('https://forms.googleapis.com/v1/forms', {
                          method: 'POST',
                          headers: {
                            Authorization: `Bearer ${token}`,
                            'Content-Type': 'application/json',
                          },
                          body: JSON.stringify({ info: { title: newFormTitle.trim() } }),
                        });
                        const data = await res.json();
                        if (!res.ok) throw new Error(data.error?.message || 'Failed to create form.');
                        setNewFormTitle('');
                        await fetchServiceData('forms');
                        await loadFormDetails(data.formId);
                      },
                    });
                  }}
                  className="h-8 px-3 text-xs font-semibold bg-amber-500 text-zinc-950 rounded-[2px]"
                >
                  Create Form
                </button>
              </div>

              <div className="grid grid-cols-1 @md:grid-cols-2 gap-3">
                <div className="border border-zinc-200 dark:border-zinc-800 rounded-[2px] divide-y divide-zinc-200 dark:divide-zinc-800">
                  {formsList.map((fm) => (
                    <button
                      key={fm.id}
                      type="button"
                      onClick={() => void loadFormDetails(fm.id)}
                      className="w-full px-3 py-2 text-left text-xs hover:bg-zinc-50 dark:hover:bg-zinc-800/50 truncate"
                    >
                      {fm.name}
                    </button>
                  ))}
                  {formsList.length === 0 && (
                    <div className="p-4 text-xs text-zinc-500">No Google Forms found.</div>
                  )}
                </div>

                <div className="border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-950 rounded-[2px] p-3 space-y-2 text-xs">
                  <div className="font-bold">
                    {selectedFormTitle || 'Select a Form to inspect questions & responses'}
                  </div>
                  {selectedFormTitle && (
                    <>
                      <div className="font-mono text-[11px] text-emerald-500">
                        {formResponseCount} recorded response(s)
                      </div>
                      <ul className="space-y-1 list-disc list-inside text-zinc-600 dark:text-zinc-300">
                        {formQuestions.length > 0 ? (
                          formQuestions.map((q, idx) => <li key={idx}>{q}</li>)
                        ) : (
                          <li>No form items yet</li>
                        )}
                      </ul>
                    </>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* MEET */}
          {activeService === 'meet' && (
            <div className="space-y-3">
              <button
                type="button"
                onClick={() =>
                  setPendingAction({
                    title: 'Create Google Meet Space?',
                    description: 'Create a new Google Meet conference space in your account?',
                    confirmLabel: 'Create Meeting Space',
                    onConfirm: async () => {
                      const token = requireToken();
                      if (!token) return;
                      const res = await fetch('https://meet.googleapis.com/v2/spaces', {
                        method: 'POST',
                        headers: {
                          Authorization: `Bearer ${token}`,
                          'Content-Type': 'application/json',
                        },
                        body: JSON.stringify({}),
                      });
                      const data = await res.json();
                      if (!res.ok) throw new Error(data.error?.message || 'Failed to create Meet space.');
                      setMeetSpaces((prev) => [data, ...prev]);
                      if (data.meetingUri) {
                        await pinToCloudSql('meet', data.name, `Meet (${data.meetingCode || 'Room'})`, data.meetingUri);
                      }
                    },
                  })
                }
                className="h-9 px-4 text-xs font-semibold bg-amber-500 text-zinc-950 rounded-[2px] flex items-center gap-1.5"
              >
                <Video size={14} />
                Create Instant Meet Space
              </button>

              <div className="border border-zinc-200 dark:border-zinc-800 rounded-[2px] divide-y divide-zinc-200 dark:divide-zinc-800">
                {meetSpaces.map((sp, idx) => (
                  <div key={`${sp.name}-${idx}`} className="px-3 py-2.5 flex items-center justify-between gap-3 text-xs">
                    <div>
                      <div className="font-semibold font-mono">
                        {sp.meetingCode || sp.name}
                      </div>
                      {sp.meetingUri && (
                        <div className="text-[11px] font-mono text-zinc-500">{sp.meetingUri}</div>
                      )}
                    </div>
                    {sp.meetingUri && (
                      <a
                        href={sp.meetingUri}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="px-3 py-1 bg-zinc-900 dark:bg-zinc-800 text-white rounded-[2px] flex items-center gap-1"
                      >
                        Join
                        <ExternalLink size={11} />
                      </a>
                    )}
                  </div>
                ))}
                {meetSpaces.length === 0 && (
                  <div className="p-6 text-xs text-zinc-500">
                    Click &ldquo;Create Instant Meet Space&rdquo; to generate a live Google Meet room.
                  </div>
                )}
              </div>
            </div>
          )}

          {/* CLASSROOM */}
          {activeService === 'classroom' && (
            <div className="grid grid-cols-1 @md:grid-cols-2 gap-3">
              <div className="border border-zinc-200 dark:border-zinc-800 rounded-[2px] divide-y divide-zinc-200 dark:divide-zinc-800">
                {courses.map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => void loadCourseAnnouncements(c.id)}
                    className={`w-full px-3 py-2 text-left text-xs ${
                      selectedCourseId === c.id ? 'bg-amber-500/10 font-semibold' : ''
                    }`}
                  >
                    <div className="truncate">{c.name}</div>
                    {c.section && <div className="text-[11px] text-zinc-500">{c.section}</div>}
                  </button>
                ))}
                {courses.length === 0 && (
                  <div className="p-4 text-xs text-zinc-500">No Google Classroom courses found.</div>
                )}
              </div>

              <div className="border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-950 rounded-[2px] p-3 space-y-2.5 text-xs">
                <div className="font-bold">Course Announcements</div>
                {selectedCourseId ? (
                  <>
                    <div className="flex gap-1.5">
                      <input
                        type="text"
                        value={announcementDraft}
                        onChange={(e) => setAnnouncementDraft(e.target.value)}
                        placeholder="Post class announcement..."
                        className="flex-1 h-7 px-2 border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 rounded-[2px]"
                      />
                      <button
                        type="button"
                        onClick={() => {
                          if (!announcementDraft.trim() || !selectedCourseId) return;
                          setPendingAction({
                            title: 'Post Classroom Announcement?',
                            description: `Publish "${announcementDraft.trim()}" to the selected course stream?`,
                            confirmLabel: 'Publish',
                            onConfirm: async () => {
                              const token = requireToken();
                              if (!token) return;
                              const res = await fetch(
                                `https://classroom.googleapis.com/v1/courses/${encodeURIComponent(
                                  selectedCourseId
                                )}/announcements`,
                                {
                                  method: 'POST',
                                  headers: {
                                    Authorization: `Bearer ${token}`,
                                    'Content-Type': 'application/json',
                                  },
                                  body: JSON.stringify({ text: announcementDraft.trim() }),
                                }
                              );
                              if (!res.ok) throw new Error('Failed to post announcement.');
                              setAnnouncementDraft('');
                              await loadCourseAnnouncements(selectedCourseId);
                            },
                          });
                        }}
                        className="h-7 px-2.5 bg-amber-500 text-zinc-950 font-semibold rounded-[2px]"
                      >
                        Post
                      </button>
                    </div>
                    <div className="space-y-1.5 max-h-48 overflow-y-auto">
                      {announcements.map((a) => (
                        <div key={a.id} className="p-2 border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 rounded-[2px]">
                          {a.text}
                        </div>
                      ))}
                      {announcements.length === 0 && (
                        <div className="text-zinc-500">No announcements yet.</div>
                      )}
                    </div>
                  </>
                ) : (
                  <div className="text-zinc-500">Select a course on the left to view announcements.</div>
                )}
              </div>
            </div>
          )}

          {/* KEEP NOTES */}
          {activeService === 'keep' && (
            <div className="p-4 border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-950 rounded-[2px] space-y-3 text-xs">
              <div className="font-bold text-sm">Google Keep Enterprise Notice</div>
              <p className="text-zinc-600 dark:text-zinc-400 leading-relaxed">
                The Google Keep API is restricted to Google Workspace Enterprise accounts using domain-wide delegation and cannot be authorized via standard client-side sign-in. You can open Google Keep directly in a browser window or use Saffonixos Files / Google Docs / Google Tasks for synced notes.
              </p>
              <a
                href="https://keep.google.com"
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-amber-500 text-zinc-950 font-semibold rounded-[2px]"
              >
                Open Google Keep
                <ExternalLink size={12} />
              </a>
            </div>
          )}

          {/* CLOUD SQL SAVED PINS */}
          {activeService === 'pins' && (
            <div className="border border-zinc-200 dark:border-zinc-800 rounded-[2px] divide-y divide-zinc-200 dark:divide-zinc-800">
              {pins.map((pin) => (
                <div key={pin.id} className="px-3 py-2.5 flex items-center justify-between gap-3 text-xs">
                  <div className="min-w-0">
                    <div className="font-semibold truncate">{pin.title}</div>
                    <div className="text-[11px] font-mono text-zinc-500 truncate">
                      {pin.service} · {pin.resourceId}
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    {pin.url && (
                      <a
                        href={pin.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="h-7 px-2 border border-zinc-300 dark:border-zinc-700 hover:border-amber-500 rounded-[2px] flex items-center"
                      >
                        <ExternalLink size={12} />
                      </a>
                    )}
                    <button
                      type="button"
                      onClick={() => void removePinFromCloudSql(pin.id)}
                      aria-label="Remove pin"
                      className="w-8 h-8 flex items-center justify-center border border-red-500/40 text-red-500 hover:bg-red-500/10 rounded-[2px] cursor-pointer"
                    >
                      <Trash2 size={12} />
                    </button>
                  </div>
                </div>
              ))}
              {pins.length === 0 && (
                <div className="p-6 text-xs text-zinc-500 flex items-center justify-center gap-2">
                  <Bookmark size={14} />
                  <span>No pinned Workspace items yet. Pin files from Drive, Docs, Sheets, or Meet.</span>
                </div>
              )}
            </div>
          )}
          </div>
        </div>
      </div>

      {/* Explicit Confirmation Modal for all Mutating / Destructive Operations */}
      <ConfirmActionModal
        pending={pendingAction}
        busy={confirmBusy}
        onCancel={() => setPendingAction(null)}
        onConfirm={() => void executePendingConfirmation()}
      />
    </div>
  );
}
