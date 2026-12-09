import { Component, ChangeDetectionStrategy, CUSTOM_ELEMENTS_SCHEMA } from '@angular/core';
import { RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';

import { FeatureSlotComponent } from './core/feature-slot.component';

@Component({
    selector: 'app-root',
    imports: [RouterOutlet, RouterLink, RouterLinkActive, FeatureSlotComponent],
    schemas: [CUSTOM_ELEMENTS_SCHEMA],
    templateUrl: './app.component.html',
    changeDetection: ChangeDetectionStrategy.Eager,
    styleUrl: './app.component.css'
})
export class AppComponent {
  title = 'Bass Tabs';
  // build-time version from serf/safe (TAG_VERSION); empty in dev — deploy-info
  // renders nothing for 0.0.0/empty by design
  buildVersion = process.env['TAG_VERSION'] || '';
}
