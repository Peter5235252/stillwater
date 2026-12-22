import type { LocationId } from './locations';

export interface AlbumPhoto {
  id: string;
  /** Downscaled JPEG data URL captured from the frame */
  image: string;
  /** Species name for wildlife shots, or the location name for landscapes */
  title: string;
  note: string;
  speciesId: string;
  locationId: LocationId;
  locationName: string;
  timestamp: number;
  kind: 'wildlife' | 'landscape';
}

export const ALBUM_STORAGE_KEY = 'stillwater_photo_album_v1';
export const MAX_ALBUM_PHOTOS = 12;

function isAlbumPhoto(value: unknown): value is AlbumPhoto {
  if (!value || typeof value !== 'object') return false;
  const p = value as Partial<AlbumPhoto>;
  return (
    typeof p.id === 'string' &&
    typeof p.image === 'string' &&
    typeof p.title === 'string' &&
    typeof p.note === 'string' &&
    typeof p.speciesId === 'string' &&
    typeof p.locationId === 'string' &&
    typeof p.locationName === 'string' &&
    typeof p.timestamp === 'number' &&
    (p.kind === 'wildlife' || p.kind === 'landscape')
  );
}

export function loadAlbumPhotos(): AlbumPhoto[] {
  try {
    const raw = window.localStorage.getItem(ALBUM_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(isAlbumPhoto).slice(0, MAX_ALBUM_PHOTOS);
  } catch {
    return [];
  }
}

/**
 * Persists the newest-first album list. If localStorage quota is exceeded,
 * the oldest photos are dropped until the album fits.
 */
export function saveAlbumPhotos(photos: AlbumPhoto[]): AlbumPhoto[] {
  let list = photos.slice(0, MAX_ALBUM_PHOTOS);
  while (list.length > 0) {
    try {
      window.localStorage.setItem(ALBUM_STORAGE_KEY, JSON.stringify(list));
      return list;
    } catch {
      list = list.slice(0, list.length - 1);
    }
  }
  try {
    window.localStorage.removeItem(ALBUM_STORAGE_KEY);
  } catch {
    // Ignore storage errors
  }
  return [];
}

export function addAlbumPhoto(photos: AlbumPhoto[], photo: AlbumPhoto): AlbumPhoto[] {
  return saveAlbumPhotos([photo, ...photos.filter((p) => p.id !== photo.id)]);
}

export function removeAlbumPhoto(photos: AlbumPhoto[], id: string): AlbumPhoto[] {
  return saveAlbumPhotos(photos.filter((p) => p.id !== id));
}

export function clearAlbumPhotos(): AlbumPhoto[] {
  return saveAlbumPhotos([]);
}
