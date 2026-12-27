/** How this app's own server asks the sources that answer no page of another site, and how it hands on what they said. */

import type { ServerResponse } from 'node:http';

import { SourceError } from './src/calendar/parse.ts';

export type Fetch = (url: string, init?: RequestInit) => Promise<Response>;

const TIMEOUT_MS = 25_000;
const MAX_REDIRECTS = 3;

/** Reads one source for the page. */
export class Http {
  constructor(
    private readonly fetch: Fetch,
    /** The source's name in what is said about it. */
    private readonly name: string,
    /** What was read of files that say when they last changed, by address. */
    readonly files: Map<string, { modified: string; body: string }> = new Map(),
    /** No answer of this source is longer. */
    private readonly maxBytes = 12 * 1024 * 1024,
  ) {}

  /** Goes where a source redirects only within its own site: an answer never sends this server elsewhere, least of all to the computer it runs on. */
  async open(url: string, init: RequestInit = {}): Promise<Response> {
    const signal = AbortSignal.timeout(TIMEOUT_MS);
    let address = url;
    for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
      let response: Response;
      try {
        response = await this.fetch(address, { ...init, signal, redirect: 'manual' });
      } catch (error) {
        throw this.unreached(error);
      }
      if (response.status < 300 || response.status > 399) {
        if (response.ok) return response;
        await response.body?.cancel();
        throw new SourceError(`${this.name} answered with an error (${response.status})`, response.status);
      }
      await response.body?.cancel();
      const target = new URL(response.headers.get('location') ?? '', address);
      if (target.origin !== new URL(url).origin || init.method === 'POST') throw new SourceError(`${this.name} pointed to another address`);
      address = target.href;
    }
    throw new SourceError(`${this.name} redirected in a circle`);
  }

  async text(url: string, init?: RequestInit): Promise<string> {
    return this.body(await this.open(url, init));
  }

  /** The answer's text, given up on as soon as it is longer than any source has reason to send. */
  async body(response: Response): Promise<string> {
    if (response.body === null) return '';
    const decoder = new TextDecoder();
    let [text, bytes] = ['', 0];
    try {
      for await (const chunk of response.body) {
        bytes += chunk.byteLength;
        // Leaving the loop cancels the rest.
        if (bytes > this.maxBytes) throw new SourceError(`${this.name} sent more than expected`);
        text += decoder.decode(chunk, { stream: true });
      }
    } catch (error) {
      throw error instanceof SourceError ? error : this.unreached(error);
    }
    return text + decoder.decode();
  }

  private unreached(error: unknown): SourceError {
    return new SourceError(`${this.name} ${error instanceof Error && error.name === 'TimeoutError' ? 'did not answer in time' : 'could not be reached'}`);
  }

  post(url: string, payload: unknown): Promise<string> {
    return this.text(url, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify(payload) });
  }

  /** What `read` makes of the page, or its complaint with the source's name in front. */
  read<T>(read: () => T): T {
    try {
      return read();
    } catch (error) {
      throw error instanceof SourceError ? new SourceError(`${this.name} ${error.message}`, error.status) : error;
    }
  }
}

export function sendJson(res: ServerResponse, answer: unknown): void {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.end(JSON.stringify(answer));
}
