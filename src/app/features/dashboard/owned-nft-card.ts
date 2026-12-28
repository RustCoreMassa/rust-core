import {
  ChangeDetectionStrategy,
  Component,
  effect,
  inject,
  input,
  signal,
  untracked,
} from '@angular/core';
import { RouterLink } from '@angular/router';
import { NftMetadata, NftMetadataQueue } from '../../core/launchpad/nft-metadata';

/**
 * One NFT the wallet holds, for My dashboard: its image on top, then its name, its collection
 * and a line of its description. Metadata comes through the shared queue.
 */
@Component({
  selector: 'app-owned-nft-card',
  imports: [RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <a class="card nft" [routerLink]="['/collections', collection(), tokenId().toString()]">
      <div class="image">
        @if (meta() === undefined) {
          <span class="skeleton fill"></span>
        } @else if (meta()?.image && !failed()) {
          <img
            [src]="meta()!.image"
            alt=""
            loading="lazy"
            decoding="async"
            referrerpolicy="no-referrer"
            (error)="failed.set(true)"
          />
        } @else {
          <span class="no-image">#{{ tokenId() }}</span>
        }
      </div>
      <div class="caption">
        <strong class="name">{{ meta()?.name || '#' + tokenId() }}</strong>
        <span class="muted collection">{{ collectionName() }} · #{{ tokenId() }}</span>
        @if (meta()?.description; as description) {
          <p class="description">{{ description }}</p>
        }
      </div>
    </a>
  `,
  styles: `
    :host {
      display: grid;
    }

    .nft {
      display: grid;
      align-content: start;
      gap: 10px;
      padding: 10px;
    }

    .image {
      display: grid;
      place-items: center;
      aspect-ratio: 1;
      overflow: hidden;
      border-radius: var(--radius-md);
      background: var(--bg-elevated-2);
    }

    .image img {
      width: 100%;
      height: 100%;
      object-fit: cover;
    }

    .fill {
      width: 100%;
      height: 100%;
    }

    .no-image {
      color: var(--gray-500);
      font: 700 22px/1 var(--font-display);
    }

    .caption {
      display: grid;
      gap: 2px;
      min-width: 0;
      padding: 0 4px 4px;
    }

    .name,
    .collection {
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }

    .name {
      font-size: 15px;
    }

    .collection {
      font-size: 12px;
    }

    .description {
      display: -webkit-box;
      margin: 4px 0 0;
      overflow: hidden;
      color: var(--gray-300);
      font-size: 13px;
      -webkit-line-clamp: 2;
      -webkit-box-orient: vertical;
    }
  `,
})
export class OwnedNftCard {
  private readonly queue = inject(NftMetadataQueue);

  readonly collection = input.required<string>();
  readonly tokenId = input.required<bigint>();
  readonly collectionName = input('');

  /** undefined = loading, null = unusable. */
  protected readonly meta = signal<NftMetadata | null | undefined>(undefined);
  protected readonly failed = signal(false);

  constructor() {
    effect(() => {
      const collection = this.collection();
      const id = this.tokenId();
      untracked(() => {
        this.meta.set(undefined);
        this.failed.set(false);
        void this.queue.get(collection, id).then((meta) => {
          if (collection === this.collection() && id === this.tokenId()) this.meta.set(meta);
        });
      });
    });
  }
}
