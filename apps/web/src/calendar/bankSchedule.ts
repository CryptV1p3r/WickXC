/**
 * When six central banks announce their interest rates in 2027, typed in from the schedule each
 * publishes (the address stands beside it; read on 29 December 2026). They change once a year, so
 * nothing here loads them: the dates of a new year are typed in when they are announced. The Fed's
 * stand in only for the months its own calendar does not list yet.
 */

import { zonedTime } from '../shell/zonedTime.ts';
import type { Release } from './parse.ts';
import type { Office } from './sources.ts';

/** The entry that `INDICATORS` waits for. */
export const DECISION = 'Interest rate decision';
/** The Fed's own name for it. */
export const FOMC = 'FOMC Meeting';

/** The bank, the time and zone of its announcement, and the days. Of a meeting of two days it is the second. */
const SCHEDULE: readonly (readonly [office: Office, clock: string, zone: string, dates: string])[] = [
  // https://www.federalreserve.gov/newsevents/pressreleases/monetary20261112a.htm: the meeting of October decides no rate.
  ['fed', '14:00', 'America/New_York', '2027-01-27 2027-03-17 2027-04-28 2027-06-09 2027-07-28 2027-09-15 2027-11-17'],
  // https://www.bankofengland.co.uk/monetary-policy/upcoming-mpc-dates
  ['boe', '12:00', 'Europe/London', '2027-02-04 2027-03-18 2027-04-29 2027-06-17 2027-07-29 2027-09-16 2027-11-04 2027-12-16'],
  // https://www.bankofcanada.ca/2026/07/bank-canada-publishes-2027-schedule-policy-interest-rate-announcements-other-major-publications/
  ['boc', '09:45', 'America/Toronto', '2027-01-27 2027-03-03 2027-04-28 2027-06-02 2027-07-21 2027-09-08 2027-10-27 2027-12-08'],
  // https://www.boj.or.jp/en/mopo/mpmsche_minu/index.htm: no time is set, it announces when the meeting ends, mostly around noon.
  ['boj', '12:00', 'Asia/Tokyo', '2027-01-22 2027-03-18 2027-04-28 2027-06-11 2027-07-22 2027-09-22 2027-10-29 2027-12-17'],
  // https://www.rba.gov.au/schedules-events/board-meeting-schedules.html
  ['rba', '14:30', 'Australia/Sydney', '2027-02-09 2027-03-23 2027-05-04 2027-06-22 2027-08-10 2027-09-28 2027-11-02 2027-12-14'],
  // https://www.snb.ch/en/services-events/digital-services/event-schedule
  ['snb', '09:30', 'Europe/Zurich', '2027-03-18 2027-06-24 2027-09-23 2027-12-16'],
];

export const BANK_RELEASES: Partial<Record<Office, readonly Release[]>> = Object.fromEntries(
  SCHEDULE.map(([office, clock, zone, dates]) => [office, dates.split(' ').map((date): Release => ({ office, title: office === 'fed' ? FOMC : DECISION, ts: zonedTime(`${date}T${clock}`, zone) ?? Number.NaN, period: null }))]),
);
