import { Component, OnInit, inject, ChangeDetectionStrategy, ChangeDetectorRef } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';

import { ApiService } from '../../services/api.service';
import { LibraryStats, LibraryItem } from '../../models';

// Groove-grid rows, kick at the bottom (mirrors drum's S131 grid).
const GINSTR = ['crash', 'ride', 'hatO', 'hatC', 'snare', 'kick'];
const INSTRS = [
  'kick', 'snare', 'hatC', 'hatO', 'ride', 'crash', 'tomH', 'tomM', 'tomL',
];

@Component({
    selector: 'app-library-page',
    imports: [CommonModule, FormsModule],
    templateUrl: './library.component.html',
    changeDetection: ChangeDetectionStrategy.Eager,
    styleUrl: './library.component.css'
})
export class LibraryComponent implements OnInit {
  private api = inject(ApiService);
  private cdr = inject(ChangeDetectorRef);

  readonly ginstr = GINSTR;
  readonly instrs = INSTRS;
  readonly steps = Array.from({ length: 16 }, (_, i) => i);

  stats: LibraryStats | null = null;
  statsError = false;

  // filters
  q = '';
  folder = '';
  bpmMin = '';
  bpmMax = '';
  sig = '';
  swing = '';
  fill = '';
  /** 'any' | 'must' | 'mustnot' per instrument */
  instrState: Record<string, string> = Object.fromEntries(INSTRS.map((i) => [i, 'any']));
  groove: Record<string, number> = Object.fromEntries(GINSTR.map((i) => [i, 0]));
  exact = false;

  items: LibraryItem[] = [];
  total = -1;
  offset = 0;
  searching = false;
  error = '';

  ngOnInit(): void {
    this.api.getLibraryStats().subscribe({
      next: (s) => {
        this.stats = s;
        this.cdr.markForCheck();
      },
      error: () => {
        this.statsError = true;
        this.cdr.markForCheck();
      },
    });
  }

  cycleInstr(i: string): void {
    const s = this.instrState[i];
    this.instrState[i] = s === 'any' ? 'must' : s === 'must' ? 'mustnot' : 'any';
  }

  toggleStep(inst: string, s: number): void {
    this.groove[inst] ^= 1 << s;
  }

  clearGroove(): void {
    for (const inst of GINSTR) this.groove[inst] = 0;
  }

  hasGroove(): boolean {
    return GINSTR.some((i) => this.groove[i]);
  }

  fileName(it: LibraryItem): string {
    return it.path.split('/').pop() || it.path;
  }

  feel(it: LibraryItem): string {
    return it.swing >= 1.25 ? 'swing' : 'straight';
  }

  stepOn(mask: number | undefined | null, s: number): boolean {
    return !!((mask || 0) & (1 << s));
  }

  scan(): void {
    const root = window.prompt('Folder of .mid files to index (on the server):');
    if (!root) return;
    this.api.scanLibrary(root).subscribe(() =>
      this.api.getLibraryStats().subscribe((s) => {
        this.stats = s;
        this.cdr.markForCheck();
      })
    );
  }

  search(reset = true): void {
    if (reset) this.offset = 0;
    const p = new URLSearchParams();
    if (this.q.trim()) p.set('q', this.q.trim());
    if (this.folder) p.set('folder', this.folder);
    if (this.bpmMin) p.set('bpmMin', this.bpmMin);
    if (this.bpmMax) p.set('bpmMax', this.bpmMax);
    if (this.sig) p.set('sig', this.sig);
    if (this.swing) p.set('swing', this.swing);
    if (this.fill) p.set('fill', this.fill);
    for (const i of INSTRS) {
      if (this.instrState[i] === 'must') p.append('instr', i);
      if (this.instrState[i] === 'mustnot') p.append('noinstr', i);
    }
    for (const inst of GINSTR) {
      if (this.groove[inst]) p.append('mask_' + inst, String(this.groove[inst]));
    }
    if (this.exact) p.set('exact', '1');
    if (this.offset) p.set('offset', String(this.offset));

    this.searching = true;
    this.error = '';
    this.api.librarySearch(p).subscribe({
      next: (r) => {
        this.searching = false;
        if (!r.ok) {
          this.error = 'search failed';
          this.cdr.markForCheck();
          return;
        }
        this.total = r.total;
        this.items = r.items;
        this.cdr.markForCheck();
      },
      error: () => {
        this.searching = false;
        this.error = 'search failed';
        this.cdr.markForCheck();
      },
    });
  }

  next(): void {
    this.offset += this.items.length;
    this.search(false);
  }
}
