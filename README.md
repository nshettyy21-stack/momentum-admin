# momentum-admin

Admin console for the MOMENTUM app: https://nshettyy21-stack.github.io/momentum-admin/

- **Insights:** a funnel from sign-up to Plus, daily, weekly and monthly active users, stickiness, a 30-day active-users chart, weekly retention by sign-up week, and the longest streaks.
- **Overview:** users, active today, Plus members, points outstanding, rewards claimed, tasks and doses today, and a 14-day chart.
- **Users:** search, filter, sort and export CSV. Each user has:
  - overview with a 28-day activity map
  - timeline of everything they did (sign-up, points, rewards, skipped doses, badges, admin changes)
  - private notes and tags (e.g. `vip`, `needs-help`), with a tag filter in the Users list
  - points history
  - tasks
  - medicines
  - daily log
  - rewards
  - wardrobe
  - settings and caregiver
  - admin changes
  - raw data
- **Edit:** add or remove points, change plan, edit profile, edit or remove tasks, pause or remove medicines, edit raw data, delete a user's data. The user's app picks up changes the next time it opens.
- **Activity / Rewards claimed / Medicine adherence:** views across all users.
- **Announcements:** send a banner to everyone's app, or only Basic or Plus members, and end it when it is no longer needed.
- **Phone notifications:** Setup has step-by-step instructions and a **Copy function code** button for the `momentum-push` Supabase function (`setup/momentum-push.ts`), plus how many phones have notifications on.
- **Test users:** Setup → **Add 10 test users** creates realistic pretend people (marked TEST, @example.com, can't log in) so every page has something to show. **Remove test users** deletes only them. You can also hide them from every page.
- **Admin log:** every change, with who made it, when, the user and the details.
- **Terminal:** type `help` in the command bar, e.g. `open priya`, `points priya@x.com +100 bonus`, `plan priya@x.com plus`, `stats`, `tag priya@x.com vip`, `announce New feature today!`. Press **Ctrl+K** or **/** to jump to the command bar.

**One-time setup for editing:** open **Setup** in the console, copy the SQL, and run it in Supabase → SQL Editor. Viewing works without it. If you ran an earlier version of the SQL, run it again: it adds the notes and announcements tables and is safe to re-run.

Admin access is controlled in Supabase by `is_momentum_admin()`.
