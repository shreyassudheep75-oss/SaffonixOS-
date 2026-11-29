import { initializeApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithPopup,
  User,
} from 'firebase/auth';
import firebaseConfig from '../../firebase-applet-config.json';

const app = initializeApp(firebaseConfig);
export const auth = getAuth(app);

export const SCOPES = [
  'https://www.googleapis.com/auth/drive',
  'https://www.googleapis.com/auth/drive.file',
  'https://www.googleapis.com/auth/drive.readonly',
  'https://www.googleapis.com/auth/drive.metadata.readonly',
  'https://www.googleapis.com/auth/spreadsheets',
  'https://www.googleapis.com/auth/spreadsheets.readonly',
  'https://www.googleapis.com/auth/gmail.readonly',
  'https://www.googleapis.com/auth/gmail.modify',
  'https://www.googleapis.com/auth/gmail.send',
  'https://www.googleapis.com/auth/gmail.compose',
  'https://www.googleapis.com/auth/calendar',
  'https://www.googleapis.com/auth/calendar.events',
  'https://www.googleapis.com/auth/documents',
  'https://www.googleapis.com/auth/documents.readonly',
  'https://www.googleapis.com/auth/tasks',
  'https://www.googleapis.com/auth/tasks.readonly',
  'https://www.googleapis.com/auth/chat.spaces.readonly',
  'https://www.googleapis.com/auth/chat.messages',
  'https://www.googleapis.com/auth/chat.messages.readonly',
  'https://www.googleapis.com/auth/forms.body',
  'https://www.googleapis.com/auth/forms.body.readonly',
  'https://www.googleapis.com/auth/forms.responses.readonly',
  'https://www.googleapis.com/auth/meetings.space.created',
  'https://www.googleapis.com/auth/meetings.space.readonly',
  'https://www.googleapis.com/auth/classroom.courses.readonly',
  'https://www.googleapis.com/auth/classroom.coursework.me.readonly',
  'https://www.googleapis.com/auth/classroom.announcements',
  'https://www.googleapis.com/auth/classroom.announcements.readonly',
];

const provider = new GoogleAuthProvider();
for (const scope of SCOPES) {
  provider.addScope(scope);
}

let isSigningIn = false;
// Strictly in-memory OAuth access token caches (never stored in localStorage/sessionStorage)
let cachedAccessToken: string | null = null;
let cachedYouTubeToken: string | null = null;
const tokenListeners = new Set<(token: string | null) => void>();
const youtubeTokenListeners = new Set<(token: string | null) => void>();

function notifyTokenListeners(token: string | null) {
  for (const listener of tokenListeners) {
    try {
      listener(token);
    } catch {
      // ignore listener errors
    }
  }
}

function notifyYouTubeTokenListeners(token: string | null) {
  for (const listener of youtubeTokenListeners) {
    try {
      listener(token);
    } catch {
      // ignore listener errors
    }
  }
}

export const subscribeAccessToken = (listener: (token: string | null) => void): (() => void) => {
  tokenListeners.add(listener);
  return () => {
    tokenListeners.delete(listener);
  };
};

export const subscribeYouTubeAccessToken = (
  listener: (token: string | null) => void
): (() => void) => {
  youtubeTokenListeners.add(listener);
  return () => {
    youtubeTokenListeners.delete(listener);
  };
};

export const initAuth = (
  onAuthSuccess?: (user: User, token: string) => void,
  onAuthFailure?: () => void
) => {
  return onAuthStateChanged(auth, (user: User | null) => {
    if (user) {
      if (cachedAccessToken) {
        onAuthSuccess?.(user, cachedAccessToken);
      } else if (!isSigningIn) {
        cachedAccessToken = null;
        notifyTokenListeners(null);
        onAuthFailure?.();
      }
    } else {
      cachedAccessToken = null;
      cachedYouTubeToken = null;
      notifyTokenListeners(null);
      notifyYouTubeTokenListeners(null);
      onAuthFailure?.();
    }
  });
};

export const googleSignIn = async (): Promise<{
  user: User;
  accessToken: string;
} | null> => {
  try {
    isSigningIn = true;
    const result = await signInWithPopup(auth, provider);
    const credential = GoogleAuthProvider.credentialFromResult(result);
    if (!credential?.accessToken) {
      throw new Error('Failed to obtain Google Workspace access token.');
    }
    cachedAccessToken = credential.accessToken;
    notifyTokenListeners(cachedAccessToken);
    return { user: result.user, accessToken: cachedAccessToken };
  } finally {
    isSigningIn = false;
  }
};

const basicProfileProvider = new GoogleAuthProvider();
basicProfileProvider.setCustomParameters({ prompt: 'select_account' });

export const googleBasicSignIn = async (): Promise<User | null> => {
  try {
    isSigningIn = true;
    const result = await signInWithPopup(auth, basicProfileProvider);
    return result.user;
  } finally {
    isSigningIn = false;
  }
};

export const YOUTUBE_READONLY_SCOPE = 'https://www.googleapis.com/auth/youtube.readonly';

const youtubeProvider = new GoogleAuthProvider();
youtubeProvider.addScope(YOUTUBE_READONLY_SCOPE);
youtubeProvider.setCustomParameters({ prompt: 'select_account' });

export const googleYouTubeSignIn = async (): Promise<{
  user: User;
  accessToken: string;
} | null> => {
  try {
    isSigningIn = true;
    const result = await signInWithPopup(auth, youtubeProvider);
    const credential = GoogleAuthProvider.credentialFromResult(result);
    if (!credential?.accessToken) {
      throw new Error('Google did not return a YouTube API access token.');
    }
    cachedYouTubeToken = credential.accessToken;
    notifyYouTubeTokenListeners(cachedYouTubeToken);
    return { user: result.user, accessToken: cachedYouTubeToken };
  } finally {
    isSigningIn = false;
  }
};

export const getAccessToken = (): string | null => cachedAccessToken;
export const getYouTubeAccessToken = (): string | null => cachedYouTubeToken;
export const clearYouTubeAccessToken = (): void => {
  cachedYouTubeToken = null;
  notifyYouTubeTokenListeners(null);
};

export const getFirebaseIdToken = async (): Promise<string | null> => {
  const user = auth.currentUser;
  if (!user) return null;
  return user.getIdToken();
};

export const logout = async () => {
  cachedAccessToken = null;
  cachedYouTubeToken = null;
  notifyTokenListeners(null);
  notifyYouTubeTokenListeners(null);
  await auth.signOut();
};
