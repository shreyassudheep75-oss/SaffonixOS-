export interface YouTubeComment {
  id: string;
  author: string;
  time: string;
  text: string;
}

export interface YouTubeVideoItem {
  id: string;
  youtubeId: string;
  title: string;
  channel: string;
  subscriberCount?: string;
  category: string;
  duration: string;
  views: string;
  published: string;
  thumbnail: string;
  description: string;
  comments?: YouTubeComment[];
}

export const YOUTUBE_CATALOG: YouTubeVideoItem[] = [
  {
    id: 'aqz-KE-bpKQ',
    youtubeId: 'aqz-KE-bpKQ',
    title: 'Big Buck Bunny 60fps 4K - Official Blender Foundation Short Film',
    channel: 'Blender',
    category: 'Featured',
    duration: '10:34',
    views: '22M views',
    published: 'Official 4K',
    thumbnail: 'https://i.ytimg.com/vi/aqz-KE-bpKQ/hqdefault.jpg',
    description:
      'Official 4K 60fps Blender Foundation animated short film, playable directly inside the Saffonixos YouTube player.',
    comments: [],
  },
  {
    id: 'LXb3EKWsInQ',
    youtubeId: 'LXb3EKWsInQ',
    title: 'COSTA RICA IN 4K 60fps HDR (Ultra HD)',
    channel: 'Jacob + Katie Schwarz',
    category: '4K Nature',
    duration: '5:14',
    views: '149M views',
    published: '4K HDR',
    thumbnail: 'https://i.ytimg.com/vi/LXb3EKWsInQ/hqdefault.jpg',
    description:
      'Ultra HD 60fps wildlife and rainforest cinematography filmed across Costa Rica.',
    comments: [],
  },
  {
    id: '4xDzrJKXOOY',
    youtubeId: '4xDzrJKXOOY',
    title: 'synthwave radio - beats to chill/game to',
    channel: 'Lofi Girl',
    category: 'Lofi',
    duration: 'LIVE',
    views: 'Live Stream',
    published: 'Live now',
    thumbnail: 'https://i.ytimg.com/vi/4xDzrJKXOOY/hqdefault.jpg',
    description:
      '24/7 Synthwave & chillwave livestream from Lofi Girl.',
    comments: [],
  },
  {
    id: '5yx6BWlEVcY',
    youtubeId: '5yx6BWlEVcY',
    title: 'Chillhop Radio - jazzy & lofi hip hop beats',
    channel: 'Chillhop Music',
    category: 'Music',
    duration: 'LIVE',
    views: 'Live Stream',
    published: 'Live now',
    thumbnail: 'https://i.ytimg.com/vi/5yx6BWlEVcY/hqdefault.jpg',
    description:
      '24/7 jazzy beats and instrumental hip hop radio by Chillhop Music.',
    comments: [],
  },
];

export function extractYouTubeId(input: string): string | null {
  const trimmed = input.trim();
  if (!trimmed) return null;
  if (/^[a-zA-Z0-9_-]{11}$/.test(trimmed)) return trimmed;
  try {
    const url = new URL(trimmed.startsWith('http') ? trimmed : `https://${trimmed}`);
    const host = url.hostname.toLowerCase();
    const isYouTubeHost =
      host === 'youtu.be' ||
      host.endsWith('.youtu.be') ||
      host === 'youtube.com' ||
      host.endsWith('.youtube.com') ||
      host.endsWith('.youtube-nocookie.com');
    if (!isYouTubeHost) return null;

    if (host.includes('youtu.be')) {
      const id = url.pathname.replace(/^\/+/, '').split('/')[0] ?? '';
      return /^[a-zA-Z0-9_-]{11}$/.test(id) ? id : null;
    }

    const v = url.searchParams.get('v');
    if (v && /^[a-zA-Z0-9_-]{11}$/.test(v)) return v;

    const parts = url.pathname.split('/').filter(Boolean);
    for (const marker of ['embed', 'shorts', 'live', 'v']) {
      const idx = parts.indexOf(marker);
      if (idx !== -1 && parts[idx + 1]) {
        const candidate = parts[idx + 1].slice(0, 11);
        if (/^[a-zA-Z0-9_-]{11}$/.test(candidate)) return candidate;
      }
    }
  } catch {
    return null;
  }
  return null;
}
