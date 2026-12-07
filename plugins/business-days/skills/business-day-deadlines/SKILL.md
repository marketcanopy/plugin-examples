---
name: business-day-deadlines
description: Use when a deadline, notice period or due date is counted in business days or working days, or when someone asks which days are US federal holidays.
metadata:
  canopy-triggers: what date is 10 business days from today | how many working days until the renewal | when is the 30 business day notice due | is Monday a federal holiday
  canopy-non-triggers: how many days until Friday | what time is it in London | book a meeting next week
---

# Business-day deadlines

Always calculate business days with the Business days tools. Do not count them in your head: holidays move from year to year.

1. Work out the start date. "Today" is the person's local date. If the start is a document's date (a notice, a policy's effective date), find it first and say which date you used.
2. To find a due date, call `add_business_days` with the start and the number of days. Use a negative number to count back from a deadline.
3. To find how many business days are left, call `count_business_days` with today and the deadline.
4. When the answer skipped holidays, name them, so the person can see why the date moved.

Business days here are US: Monday to Friday, without observed US federal holidays. If the deadline follows another country's or a state's calendar, say that the answer uses the US federal calendar.
