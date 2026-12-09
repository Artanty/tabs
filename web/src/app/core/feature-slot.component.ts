import { Component, ElementRef, Input, OnChanges, SimpleChanges, ChangeDetectionStrategy } from '@angular/core';

import { FEATURE_ROWS } from './features.config';

// Generic feature-slot wrapper (safe@web / plst FeatureSlot pattern):
// looks up the config row for the slot, injects the feature bundle script once
// per URL, mounts the custom element with string attrs into this component's
// host. Renders NOTHING on any failure — a feature must never break the host
// page. CUSTOM_ELEMENTS_SCHEMA is enabled in the shell component.
const loadedScripts = new Set<string>();

@Component({
  selector: 'feat-slot',
  standalone: true,
  imports: [],
  changeDetection: ChangeDetectionStrategy.Eager,
  template: `@if (elementName) {}`,
})
export class FeatureSlotComponent implements OnChanges {
  @Input({ required: true }) slot!: string;
  /** String values only — attrs cross the web-component boundary as strings. */
  @Input() attrs: Record<string, string> = {};

  elementName: string | null = null;

  constructor(private elRef: ElementRef<HTMLElement>) {}

  ngOnChanges(_changes: SimpleChanges): void {
    const row = FEATURE_ROWS.find((r) => r.slot === this.slot);
    if (!row) {
      this.elementName = null;
      return; // nothing configured for this slot — render nothing
    }

    this.elementName = row.element;
    const url = `${row.baseUrl}/${row.id}/${row.version}/${row.namespace}/`;
    this.mountWhenReady(url, row.element);
  }

  private mountWhenReady(url: string, element: string): void {
    if (loadedScripts.has(url)) {
      // wait a microtask: a just-finished script's customElements.define is queued
      Promise.resolve().then(() => this.create(element));
      return;
    }
    const script = document.createElement('script');
    script.src = url;
    script.onload = () => {
      loadedScripts.add(url);
      this.create(element);
    };
    script.onerror = () => {
      this.elementName = null; // silent-fail: a feature never breaks the host page
    };
    document.head.appendChild(script);
  }

  private create(element: string): void {
    if (!this.elementName) return; // slot went dark before the script landed
    const host = this.elRef.nativeElement;
    host.replaceChildren();
    const el = document.createElement(element);
    for (const [k, v] of Object.entries(this.attrs)) {
      if (v !== undefined && v !== null) el.setAttribute(k, String(v));
    }
    host.appendChild(el);
  }
}
