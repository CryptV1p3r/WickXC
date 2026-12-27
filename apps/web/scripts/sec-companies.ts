/**
 * Renews `sec-companies.json`, the SEC's list of companies with their tickers that the app brings
 * along. The SEC hands this list only to programs that name a person to write to, and the app names
 * no one, so its server reads this copy (`secFeeds.ts`). Figures of companies need no such name.
 *
 * Download https://www.sec.gov/files/company_tickers_exchange.json in a browser and pass the file,
 * or set QT_SEC_USER_AGENT (`Name address@example.com`) and leave it out:
 *
 *   pnpm --filter @quantterminal/web companies [company_tickers_exchange.json]
 */

import { readFileSync, statSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { parseSecCompanies, type SecCompany } from '../../../packages/sdk-ts/src/market/sec.ts';
import { COMPANIES_FILE, COMPANIES_URL } from '../secFeeds.ts';

async function official(): Promise<{ text: string; at: Date }> {
  const [path, agent] = [process.argv[2], process.env.QT_SEC_USER_AGENT?.trim()];
  if (path !== undefined) {
    // pnpm runs this in apps/web; the path is from where it was called.
    const file = resolve(process.env.INIT_CWD ?? '.', path);
    return { text: readFileSync(file, 'utf8'), at: statSync(file).mtime };
  }
  if (agent === undefined || agent === '') throw new Error(`pass a file downloaded from ${COMPANIES_URL}, or set QT_SEC_USER_AGENT`);
  const response = await fetch(COMPANIES_URL, { headers: { 'User-Agent': agent, Accept: 'application/json' } });
  if (!response.ok) throw new Error(`the SEC answered ${response.status}`);
  return { text: await response.text(), at: new Date() };
}

const line = ({ cik, name, symbol, exchange }: SecCompany): string => JSON.stringify([Number(cik), name, symbol, exchange]);

const { text, at } = await official();
const companies = parseSecCompanies(JSON.parse(text));
writeFileSync(COMPANIES_FILE, `{"as_of":"${at.toISOString().slice(0, 10)}","fields":["cik","name","ticker","exchange"],"data":[\n${companies.map(line).join(',\n')}\n]}\n`);
console.log(`${COMPANIES_FILE}: ${companies.length} companies`);
