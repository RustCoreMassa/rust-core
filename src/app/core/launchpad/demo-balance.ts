import { MAS_DECIMALS } from '../massa/massa-reader';
import { toUnits } from '../utils/token-amount';
import { HeldToken, masHolding } from './token-balances';

/**
 * Made-up holdings for My Balance (`environment.demoBalance`, development builds only): open
 * /me?demo to see the list and the ring without a wallet. Amounts are decimal text.
 */
export interface DemoBalance {
  /** USD per MAS. */
  readonly masUsd: number;
  readonly mas: string;
  readonly tokens: readonly {
    readonly name: string;
    readonly symbol: string;
    readonly kind: 'token' | 'meme';
    /** Shown as imported into the registry. */
    readonly imported?: boolean;
    readonly decimals: number;
    readonly balance: string;
    /** MAS per whole token; null = no price. */
    readonly masPrice: number | null;
  }[];
}

/** The demo as the dashboard's balance state: rows (no links: the tokens don't exist) + prices. */
export function demoHoldings(demo: DemoBalance): {
  held: HeldToken[];
  masPerToken: Map<string, number>;
} {
  const masPerToken = new Map<string, number>();
  const held: HeldToken[] = [masHolding(toUnits(demo.mas, MAS_DECIMALS))];
  demo.tokens.forEach((token, i) => {
    const address = `demo-${i}`;
    if (token.masPrice !== null) masPerToken.set(address, token.masPrice);
    held.push({
      kind: token.kind,
      imported: token.imported ?? false,
      address,
      name: token.name,
      symbol: token.symbol,
      logoUrl: '',
      decimals: token.decimals,
      hidden: false,
      link: null,
      curvePrice: null,
      balance: toUnits(token.balance, token.decimals),
    });
  });
  return { held, masPerToken };
}
