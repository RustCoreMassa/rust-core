import { DatePipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';
import { RouterLink } from '@angular/router';

/**
 * Says that what the page shows came from the RustCore API because the chain didn't answer,
 * with a button to read the chain again.
 */
@Component({
  selector: 'app-api-note',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [DatePipe, RouterLink],
  template: `
    <p class="source-note muted">
      The chain didn't answer, so {{ what() }} from the <a routerLink="/api">RustCore API</a>
      @if (syncedAt(); as at) {
        (synced {{ at | date: 'HH:mm' }})
      }
      — up to about two minutes old.
      <button type="button" class="link-button" (click)="retry.emit()">Read from the chain</button>
    </p>
  `,
  styles: `
    .source-note {
      margin: 0 0 16px;
      font-size: 13px;

      a {
        color: var(--white);
      }
    }
  `,
})
export class ApiNote {
  /** What came from the API, as the subject of the sentence. */
  readonly what = input('this page comes');
  readonly syncedAt = input<Date | null>(null);
  readonly retry = output<void>();
}
