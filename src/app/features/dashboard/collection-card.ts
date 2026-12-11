import { ChangeDetectionStrategy, Component, computed, input, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { Project, SOURCE_IMPORTED, categoryLabel } from '../../core/launchpad/records';
import { httpUrl } from '../../core/utils/ipfs';
import { ProjectBadges } from '../../shared/ui/project-badges/project-badges';
import { ProjectLogo } from '../../shared/ui/project-logo/project-logo';

/**
 * One of the wallet's collections, for My dashboard: its banner on top (its logo when it has
 * none), then its name, a line of its description and whether the wallet still owns it.
 */
@Component({
  selector: 'app-collection-card',
  imports: [RouterLink, ProjectBadges, ProjectLogo],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <a class="card collection" [routerLink]="['/collections', project().address]">
      <div class="cover">
        @if (banner() && banner() !== failedBanner()) {
          <img
            [src]="banner()"
            alt=""
            loading="lazy"
            decoding="async"
            referrerpolicy="no-referrer"
            (error)="failedBanner.set(banner())"
          />
        } @else {
          <app-project-logo
            class="cover-logo"
            [url]="project().info.logoUrl"
            [symbol]="project().symbol"
          />
        }
      </div>
      <div class="body">
        <div class="title">
          <app-project-logo [url]="project().info.logoUrl" [symbol]="project().symbol" />
          <div class="names">
            <strong>{{ project().name }}</strong>
            <span class="muted">{{ project().symbol }} · {{ category() }} · {{ origin() }}</span>
          </div>
        </div>
        @if (project().info.description) {
          <p class="description">{{ project().info.description }}</p>
        }
        <div class="foot">
          <app-project-badges [project]="project()" />
          <span class="owner" [class.lost]="stillOwner() === false">
            @switch (stillOwner()) {
              @case (true) {
                You own it
              }
              @case (false) {
                Owned by someone else
              }
              @default {
                <span class="skeleton" style="width: 80px"></span>
              }
            }
          </span>
        </div>
      </div>
    </a>
  `,
  styles: `
    :host {
      display: grid;
    }

    .collection {
      display: grid;
      grid-template-rows: auto 1fr;
      overflow: hidden;
      padding: 0;
    }

    .cover {
      display: grid;
      place-items: center;
      /* The usual banner shape (e.g. 1500 × 500): a banner shows whole. */
      aspect-ratio: 3;
      overflow: hidden;
      background: var(--bg-elevated-2);
    }

    .cover img {
      width: 100%;
      height: 100%;
      object-fit: cover;
    }

    .cover-logo {
      --logo-size: 64px;
    }

    .body {
      display: grid;
      align-content: start;
      gap: 10px;
      padding: 14px 16px 16px;
    }

    .title {
      display: flex;
      align-items: center;
      gap: 10px;
      min-width: 0;
      --logo-size: 36px;
    }

    .names {
      display: grid;
      min-width: 0;
    }

    .names > * {
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }

    .names span {
      font-size: 13px;
    }

    .description {
      display: -webkit-box;
      margin: 0;
      overflow: hidden;
      color: var(--gray-300);
      font-size: 14px;
      -webkit-line-clamp: 2;
      -webkit-box-orient: vertical;
    }

    .foot {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
    }

    .owner {
      color: #7ee2a8;
      font-size: 13px;
      font-weight: 600;
    }

    .owner.lost {
      color: var(--gray-500);
    }
  `,
})
export class CollectionCard {
  readonly project = input.required<Project>();
  /** null while the current owner is being read. */
  readonly stillOwner = input<boolean | null>(null);

  /** A banner that didn't load: the logo shows instead. */
  protected readonly failedBanner = signal('');
  protected readonly banner = computed(() => httpUrl(this.project().info.bannerUrl));
  protected readonly category = computed(() =>
    categoryLabel(this.project().kind, this.project().category),
  );
  protected readonly origin = computed(() =>
    this.project().source === SOURCE_IMPORTED ? 'imported' : 'launched',
  );
}
