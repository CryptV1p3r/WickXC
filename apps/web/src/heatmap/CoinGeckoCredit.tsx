/** The words CoinGecko asks for, large enough to read, with a link to its API. */
export const COINGECKO_CREDIT = 'Powered by CoinGecko API';

export function CoinGeckoCredit() {
  return (
    <a data-testid="coingecko-credit" className="shrink-0 text-[14px] font-medium whitespace-nowrap text-ink underline-offset-2 hover:underline" href="https://www.coingecko.com/en/api" target="_blank" rel="noreferrer">
      {COINGECKO_CREDIT}
    </a>
  );
}
