import { Injectable, inject } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable } from 'rxjs';

import {
  Artist,
  ArtistSong,
  SongDetail,
  TabDetail,
  TabItem,
  SearchHit,
  ImportStatus,
  UgSearchResult,
  UgTabDetail,
  Folder,
  LibraryTabItem,
  FavoriteStatus,
  Chord,
  LibraryStats,
  LibrarySearchResult,
} from '../models';

// API base from serf/safe (PRJ_BACKEND_URL); empty in dev — same-origin /api.
// NOTE: ngx-env inlines ONLY the bracket form process.env['KEY'].
const API_BASE = `${process.env['PRJ_BACKEND_URL'] || ''}`.replace(/\/+$/, '');

const api = (path: string) => `${API_BASE}${path}`;

@Injectable({ providedIn: 'root' })
export class ApiService {
  private http = inject(HttpClient);

  getArtists(q?: string): Observable<{ items: Artist[] }> {
    return this.http.get<{ items: Artist[] }>(api('/api/artists'), {
      params: q ? { q } : {},
    });
  }

  getArtistSongs(artistId: number): Observable<{ artist: Artist; items: ArtistSong[] }> {
    return this.http.get<{ artist: Artist; items: ArtistSong[] }>(
      api(`/api/artists/${artistId}/songs`)
    );
  }

  getSong(songId: number): Observable<{ song: SongDetail; items: TabItem[] }> {
    return this.http.get<{ song: SongDetail; items: TabItem[] }>(api(`/api/songs/${songId}`));
  }

  getTab(tabId: number): Observable<TabDetail> {
    return this.http.get<TabDetail>(api(`/api/tabs/${tabId}`));
  }

  getTabFileUrl(tabId: number): string {
    return api(`/api/tabs/${tabId}/file`);
  }

  search(q: string): Observable<{ items: SearchHit[] }> {
    return this.http.get<{ items: SearchHit[] }>(api('/api/search'), { params: { q } });
  }

  scanDir(dir: string): Observable<{ scanned: number; added: number; duplicates: number }> {
    return this.http.post<{ scanned: number; added: number; duplicates: number }>(
      api('/api/import/scan'),
      { dir }
    );
  }

  indexBatch(folderId?: number): Observable<{
    processed: number;
    ok: number;
    failed: number;
    remaining: number;
    errors: { filename: string; error: string }[];
  }> {
    return this.http.post<{
      processed: number;
      ok: number;
      failed: number;
      remaining: number;
      errors: { filename: string; error: string }[];
    }>(api('/api/import/index'), { folder_id: folderId });
  }

  uploadFiles(files: File[]): Observable<{ uploaded: number; results: unknown[] }> {
    const form = new FormData();
    for (const f of files) form.append('files', f, f.name);
    return this.http.post<{ uploaded: number; results: unknown[] }>(
      api('/api/import/upload'),
      form
    );
  }

  importStatus(): Observable<ImportStatus> {
    return this.http.get<ImportStatus>(api('/api/import/status'));
  }

  ugSearch(q: string, page = 1): Observable<{ items: UgSearchResult[]; page: number; totalPages: number }> {
    return this.http.get<{ items: UgSearchResult[]; page: number; totalPages: number }>(api('/api/ug/search'), {
      params: { q, page: String(page) },
    });
  }

  ugImport(url: string): Observable<{ id: number; kind: string; duplicate: boolean; song_id: number }> {
    return this.http.post<{ id: number; kind: string; duplicate: boolean; song_id: number }>(
      api('/api/ug/import'),
      { url }
    );
  }

  getUgTab(tabId: number): Observable<UgTabDetail> {
    return this.http.get<UgTabDetail>(api(`/api/ug/tabs/${tabId}`));
  }

  getUgTabTextUrl(tabId: number): string {
    return api(`/api/ug/tabs/${tabId}/text`);
  }

  getAllTabs(): Observable<{ items: LibraryTabItem[] }> {
    return this.http.get<{ items: LibraryTabItem[] }>(api('/api/tabs/all'));
  }

  getFolders(): Observable<{ items: Folder[] }> {
    return this.http.get<{ items: Folder[] }>(api('/api/folders'));
  }

  createFolder(name: string): Observable<Folder> {
    return this.http.post<Folder>(api('/api/folders'), { name });
  }

  renameFolder(id: number, name: string): Observable<Folder> {
    return this.http.patch<Folder>(api(`/api/folders/${id}`), { name });
  }

  deleteFolder(id: number): Observable<{ ok: boolean }> {
    return this.http.delete<{ ok: boolean }>(api(`/api/folders/${id}`));
  }

  getFolder(id: number): Observable<{ folder: Folder; items: LibraryTabItem[] }> {
    return this.http.get<{ folder: Folder; items: LibraryTabItem[] }>(api(`/api/folders/${id}`));
  }

  addTabToFolder(folderId: number, kind: string, tabId: number): Observable<{ ok: boolean }> {
    return this.http.post<{ ok: boolean }>(api(`/api/folders/${folderId}/items`), { kind, tab_id: tabId });
  }

  removeTabFromFolder(folderId: number, kind: string, tabId: number): Observable<{ ok: boolean }> {
    return this.http.delete<{ ok: boolean }>(api(`/api/folders/${folderId}/items/${kind}/${tabId}`));
  }

  getFavorites(): Observable<{
    artists: Artist[];
    songs: (ArtistSong & { artist: string; artist_id: number })[];
    tabs: LibraryTabItem[];
  }> {
    return this.http.get<{
      artists: Artist[];
      songs: (ArtistSong & { artist: string; artist_id: number })[];
      tabs: LibraryTabItem[];
    }>(api('/api/favorites'));
  }

  getFavoriteIds(): Observable<FavoriteStatus> {
    return this.http.get<FavoriteStatus>(api('/api/favorites/ids'));
  }

  toggleFavorite(
    kind: 'artist' | 'song' | 'tab',
    refId: number,
    tabKind?: string
  ): Observable<{ active: boolean }> {
    return this.http.post<{ active: boolean }>(api('/api/favorites'), {
      kind,
      ref_id: refId,
      tab_kind: tabKind,
    });
  }

  getLibraryStats(): Observable<LibraryStats> {
    return this.http.get<LibraryStats>(api('/api/library/stats'));
  }

  librarySearch(params: URLSearchParams): Observable<LibrarySearchResult> {
    return this.http.get<LibrarySearchResult>(api(`/api/library/search?${params.toString()}`));
  }

  scanLibrary(root: string): Observable<{ ok: boolean; [k: string]: unknown }> {
    return this.http.post<{ ok: boolean; [k: string]: unknown }>(api('/api/library/scan'), { root });
  }

  getChords(): Observable<Chord[]> {
    return this.http.get<Chord[]>(api('/api/chords'));
  }

  getChordQualities(): Observable<string[]> {
    return this.http.get<string[]>(api('/api/chords/qualities'));
  }
}
