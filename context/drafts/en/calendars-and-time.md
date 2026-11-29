> **DRAFT — requires human editorial review before release. Drafted with AI assistance.**
>
> Editors: verify each fact against a cited reference before release, and add citations.

# Calendars and Time

Every date in this archive uses the **Gregorian calendar** and **Coordinated Universal Time (UTC)**. This document explains what those are and how to convert them.

## 1. The Gregorian calendar

### 1.1 Years, months, days

- A common year has **365 days**; a leap year has **366**.
- A year has **12 months**:

| No. | Month | Days |
| --- | ----- | ---- |
| 1 | January | 31 |
| 2 | February | 28 (29 in a leap year) |
| 3 | March | 31 |
| 4 | April | 30 |
| 5 | May | 31 |
| 6 | June | 30 |
| 7 | July | 31 |
| 8 | August | 31 |
| 9 | September | 30 |
| 10 | October | 31 |
| 11 | November | 30 |
| 12 | December | 31 |

- A **week** has 7 days: Monday, Tuesday, Wednesday, Thursday, Friday, Saturday, Sunday. Which day counts as the first day of the week varies by country; the international standard ISO 8601 uses Monday.

### 1.2 Leap years

A year is a leap year if its number is divisible by 4, **except** years divisible by 100, which are leap years only if also divisible by 400. So 2000 was a leap year; 2100 will not be. The average Gregorian year is 365.2425 days, close to the time the Earth takes to return to the same position relative to the seasons.

### 1.3 Origin

The Gregorian calendar was introduced in 1582 under Pope Gregory XIII as a correction to the older Julian calendar, whose leap-year rule (every fourth year, without exception) made the calendar drift against the seasons. At the change, ten days were skipped: in the countries that adopted it immediately, Thursday 4 October 1582 was followed by Friday 15 October 1582. Other countries adopted it later, some in the 18th, 19th or 20th centuries, so historical dates from those countries may be written in the Julian calendar.

### 1.4 Year numbering

Years are counted from a traditional reference point. Years after it are labeled "AD" (Anno Domini) or "CE" (Common Era); years before it "BC" or "BCE". In this traditional numbering there is no year zero: 1 BC is followed directly by AD 1. Some technical standards (including ISO 8601's extended years and astronomical numbering) use a year 0 equal to 1 BC.

All years in this archive are written as plain numbers in the Common Era, for example `2027`.

### 1.5 Other calendars in use in this era

Many people also use other calendars for religious, cultural or official purposes. Messages may mention dates in them. Examples include the Islamic (Hijri) calendar, which is lunar; the Hebrew calendar and the Chinese calendar, which are lunisolar; the Solar Hijri calendar; the Indian national calendar; the Ethiopian calendar; and the Buddhist Era numbering used in some countries. Conversion between these and the Gregorian calendar requires tables or software; editors should provide references.

### 1.6 Written date formats

People write dates in different orders. "03/04/2027" means 3 April in many countries and March 4 in others, notably the United States. This archive avoids ambiguity by always writing **year-month-day** with four-digit years: `2027-04-03`.

## 2. Time of day

- A day has **24 hours**; an hour has **60 minutes**; a minute has **60 seconds**.
- Times are written in 24-hour form: `00:00` is midnight at the start of a day, `12:00` noon, `23:59` one minute before the next midnight. Many people also use a 12-hour clock with "a.m." (before noon) and "p.m." (after noon).
- The **second** is defined in the International System of Units by a fixed number of oscillations of radiation from the caesium-133 atom (9,192,631,770). It does not depend on the Earth's rotation.

## 3. Coordinated Universal Time (UTC)

- **UTC** is the time standard used as the world's reference. It is kept by atomic clocks and adjusted so that it stays close to time measured by the Earth's rotation.
- Because the Earth's rotation is slightly irregular, **leap seconds** have occasionally been inserted into UTC (since 1972), making some minutes 61 seconds long. In 2022 the General Conference on Weights and Measures decided to allow the difference between atomic time and Earth-rotation time to grow larger, by or before 2035, which is expected to end the insertion of leap seconds. Editors: verify the status at the time of release.
- UTC is the same everywhere on Earth at a given instant. The letter **Z** after a time means UTC.

## 4. Time zones

- Local clock time differs from UTC by an **offset**, chosen by each country or region. Most offsets are whole hours, for example UTC−05:00 or UTC+03:00; some are half or quarter hours, for example UTC+05:30 and UTC+05:45.
- Many regions use **daylight saving time** (summer time), moving clocks forward, usually by one hour, during part of the year. Rules differ and change by law.
- A widely used record of past and present time zone rules is the IANA Time Zone Database, also called the tz database.
- Because local time depends on place, season and law, this archive records all times in UTC only.

## 5. RFC 3339 timestamps in this archive

This archive writes every timestamp in exactly this form, a subset of the standard RFC 3339 (itself based on ISO 8601):

```
YYYY-MM-DDTHH:MM:SSZ
2027-04-03T18:05:00Z
```

| Part | Meaning |
| ---- | ------- |
| `2027` | Year |
| `04` | Month (April) |
| `03` | Day of the month |
| `T` | Separator between date and time |
| `18:05:00` | Hours, minutes, seconds (24-hour) |
| `Z` | The time is in UTC |

To find the local time at the writer's location, add the offset that applied there on that date. For example, `2027-04-03T18:05:00Z` at a place with offset UTC+03:00 was 21:05 local time. The archive does not record the writer's time zone.

Some dates in the archive (for example the date of a moderation decision) are written as `YYYY-MM-DD` only, without a time.

## 6. Unix time

Computers of this era often count time as **Unix time**: the number of seconds elapsed since `1970-01-01T00:00:00Z`, not counting leap seconds. For example, Unix time `0` is the start of 1970, and Unix time `1000000000` was `2001-09-09T01:46:40Z`. Some older computer systems store Unix time in a 32-bit signed number, which overflows after `2038-01-19T03:14:07Z`.

The protocol of this archive does not use Unix time in its records, but software that reads it may.

## 7. Converting a timestamp to days since a reference

To compute intervals between dates, convert both to a count of days using the leap-year rule in Section 1.2. Tables and algorithms for this are widely published; editors should add one reference algorithm here before release.
