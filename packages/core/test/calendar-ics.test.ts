import { describe, expect, it } from "vitest";
import { buildIcsEvent, eventsFromIcs, findMeetingUrl } from "../src/calendar-ics";

const wrap = (body: string) => `BEGIN:VCALENDAR\r\nVERSION:2.0\r\nX-WR-CALNAME:Team\r\n${body}\r\nEND:VCALENDAR\r\n`;
const window = { from: new Date("2026-11-01T00:00:00Z"), to: new Date("2026-12-31T00:00:00Z") };

describe("iCalendar parsing", () => {
  it("reads a timed event in a named time zone, with escaped text and folded lines", () => {
    const [e] = eventsFromIcs(
      [
        wrap(
          [
            "BEGIN:VEVENT",
            "UID:abc@example.com",
            "DTSTART;TZID=Asia/Dhaka:20261130T100000",
            "DTEND;TZID=Asia/Dhaka:20261130T110000",
            "SUMMARY:Planning\\, Q1",
            "DESCRIPTION:Join https://meet.google.com/abc-defg-hij\\nAgenda",
            " continues here",
            "ORGANIZER;CN=Mahmud:mailto:Mahmud@Example.com",
            "ATTENDEE;CN=Rafi;PARTSTAT=ACCEPTED:mailto:rafi@example.com",
            "ATTENDEE;PARTSTAT=TENTATIVE:mailto:me@example.com",
            "END:VEVENT",
          ].join("\r\n"),
        ),
      ],
      { ...window, selfEmail: "me@example.com" },
    );
    expect(e!.title).toBe("Planning, Q1");
    // 10:00 in Dhaka (UTC+6) is 04:00 UTC.
    expect(e!.startsAt.toISOString()).toBe("2026-11-30T04:00:00.000Z");
    expect(e!.endsAt.toISOString()).toBe("2026-11-30T05:00:00.000Z");
    expect(e!.description).toContain("Agendacontinues here");
    expect(e!.meetingUrl).toBe("https://meet.google.com/abc-defg-hij");
    expect(e!.organizerEmail).toBe("mahmud@example.com");
    expect(e!.selfResponse).toBe("tentative");
    expect(e!.attendees).toHaveLength(2);
  });

  it("reads all-day events as dates, end exclusive", () => {
    const [e] = eventsFromIcs([wrap("BEGIN:VEVENT\r\nUID:d1\r\nDTSTART;VALUE=DATE:20261201\r\nDTEND;VALUE=DATE:20261203\r\nSUMMARY:Offsite\r\nEND:VEVENT")], window);
    expect(e).toMatchObject({ allDay: true, startDate: "2026-12-01", endDate: "2026-12-03" });
  });

  it("expands a weekly rule with BYDAY and COUNT, skipping EXDATE, and applies a RECURRENCE-ID override", () => {
    const events = eventsFromIcs(
      [
        wrap(
          [
            "BEGIN:VEVENT",
            "UID:standup",
            "DTSTART:20261102T090000Z",
            "DTEND:20261102T091500Z",
            "RRULE:FREQ=WEEKLY;BYDAY=MO,WE,FR;COUNT=6",
            "EXDATE:20261104T090000Z",
            "SUMMARY:Standup",
            "END:VEVENT",
            "BEGIN:VEVENT",
            "UID:standup",
            "RECURRENCE-ID:20261106T090000Z",
            "DTSTART:20261106T100000Z",
            "DTEND:20261106T101500Z",
            "SUMMARY:Standup (moved)",
            "END:VEVENT",
          ].join("\r\n"),
        ),
      ],
      window,
    );
    // Mon 2, (Wed 4 excluded), Fri 6 moved, Mon 9, Wed 11, Fri 13 → COUNT 6 includes the excluded one.
    expect(events.map((e) => e.startsAt.toISOString())).toEqual(["2026-11-02T09:00:00.000Z", "2026-11-06T10:00:00.000Z", "2026-11-09T09:00:00.000Z", "2026-11-11T09:00:00.000Z", "2026-11-13T09:00:00.000Z"]);
    expect(events[1]!.title).toBe("Standup (moved)");
    expect(events.every((e) => e.icalUid === "standup" && e.seriesId === "standup")).toBe(true);
    expect(new Set(events.map((e) => e.externalId)).size).toBe(events.length);
  });

  it("expands monthly rules like the second Tuesday, until a date, keeping local time across DST", () => {
    const events = eventsFromIcs(
      [wrap("BEGIN:VEVENT\r\nUID:review\r\nDTSTART;TZID=America/New_York:20261013T150000\r\nDTEND;TZID=America/New_York:20261013T160000\r\nRRULE:FREQ=MONTHLY;BYDAY=2TU;UNTIL=20261231T000000Z\r\nSUMMARY:Review\r\nEND:VEVENT")],
      { from: new Date("2026-10-01T00:00:00Z"), to: new Date("2027-03-01T00:00:00Z") },
    );
    // Oct 13 (EDT, UTC-4) then Nov 10 and Dec 8 (EST, UTC-5): still 15:00 local.
    expect(events.map((e) => e.startsAt.toISOString())).toEqual(["2026-10-13T19:00:00.000Z", "2026-11-10T20:00:00.000Z", "2026-12-08T20:00:00.000Z"]);
  });

  it("understands Windows time zone names from Exchange", () => {
    const [e] = eventsFromIcs([wrap('BEGIN:VEVENT\r\nUID:w\r\nDTSTART;TZID="Pacific Standard Time":20261130T090000\r\nDTEND;TZID="Pacific Standard Time":20261130T100000\r\nSUMMARY:x\r\nEND:VEVENT')], window);
    expect(e!.startsAt.toISOString()).toBe("2026-11-30T17:00:00.000Z");
  });

  it("finds video links and builds events it can read back", () => {
    expect(findMeetingUrl("Room 4", "https://us02web.zoom.us/j/123?pwd=x")).toBe("https://us02web.zoom.us/j/123?pwd=x");
    const ics = buildIcsEvent({ uid: "cmd-1@command", title: "Call; with, commas", allDay: false, startsAt: new Date("2026-11-30T10:00:00Z"), endsAt: new Date("2026-11-30T10:30:00Z") });
    const [e] = eventsFromIcs([ics], window);
    expect(e).toMatchObject({ title: "Call; with, commas", icalUid: "cmd-1@command" });
  });
});
