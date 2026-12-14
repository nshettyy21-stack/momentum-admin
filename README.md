# momentum-admin

Admin console for the MOMENTUM app: https://nshettyy21-stack.github.io/momentum-admin/

- **Overview:** users, active today, Plus members, points outstanding, rewards claimed, tasks and doses today, and a 14-day chart.
- **Users:** search, filter, sort and export CSV. Each user has:
  - overview with a 28-day activity map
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
- **Admin log:** every change, with who made it, when, the user and the details.
- **Terminal:** type `help` in the command bar, e.g. `open priya`, `points priya@x.com +100 bonus`, `plan priya@x.com plus`, `stats`.

**One-time setup for editing:** open **Setup** in the console, copy the SQL, and run it in Supabase → SQL Editor. Viewing works without it.

Admin access is controlled in Supabase by `is_momentum_admin()`.
